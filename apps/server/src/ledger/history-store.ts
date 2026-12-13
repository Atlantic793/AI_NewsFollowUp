import { archiveRows, type ArchivedRows } from "./archive.js";
import type { DatabaseSync } from "node:sqlite";
import { shanghaiDate, sourceById, type SourceDef } from "@followup/core";
import type { PriceView, RankView, StoredSnapshot } from "./store.js";

const vendorOrder = new Intl.Collator("zh-CN");

type HistoryRow = PriceView | RankView;
interface Archived extends ArchivedRows { id: number; source_id: string; archived_at: string; observed_at: string; payload: string }
export interface HistoryChoice { sourceId: string; column: "price" | "rank"; vendor: string; sourceLabel: string; name: string; kind: string; org: string; lastSeenAt: string }

export function observedDay(value: string): string {
  return value && Number.isFinite(Date.parse(value)) ? shanghaiDate(new Date(value)) : "";
}

/** 只索引快照时间和名称；原始快照继续保存在 row_archive，避免再复制一份完整历史。 */
export class HistoryStore {
  constructor(private readonly db: DatabaseSync) {
    db.exec("CREATE TABLE IF NOT EXISTS history_catalog (source_id TEXT NOT NULL, name TEXT NOT NULL, kind TEXT NOT NULL, org TEXT NOT NULL DEFAULT '', first_archive_id INTEGER, last_seen_at TEXT NOT NULL, PRIMARY KEY (source_id, name))");
  }

  initialize(current: Array<{ source: SourceDef; rows: HistoryRow[] }>): void {
    if (this.db.prepare("SELECT 1 FROM settings WHERE key = 'history_index_v1'").get()) return;
    for (const entry of this.db.prepare("SELECT id, source_id, archived_at, observed_at, row_ids, payload FROM archive_readable WHERE column_kind IN ('price','rank') ORDER BY id").iterate() as Iterable<Archived>) {
      const rows = archiveRows<HistoryRow>(entry);
      const source = sourceById(entry.source_id);
      if (!source) continue;
      const at = rows[0]?.fetchedAt ?? "";
      this.db.prepare("UPDATE row_archive SET observed_at = ?, observed_day = ? WHERE id = ?").run(at, observedDay(at), entry.id);
      this.observe(source, rows, Number(entry.id));
    }
    for (const { source, rows } of current) this.observe(source, rows);
    this.db.prepare("INSERT INTO settings (key, value) VALUES ('history_index_v1','1')").run();
  }

  observe(source: SourceDef, rows: HistoryRow[], archiveId: number | null = null): void {
    if (source.column !== "price" && source.column !== "rank") return;
    const insert = this.db.prepare("INSERT INTO history_catalog (source_id,name,kind,org,first_archive_id,last_seen_at) VALUES (?,?,?,?,?,?) ON CONFLICT(source_id,name) DO UPDATE SET kind=excluded.kind, org=CASE WHEN excluded.org <> '' THEN excluded.org ELSE history_catalog.org END, first_archive_id=COALESCE(history_catalog.first_archive_id,excluded.first_archive_id), last_seen_at=excluded.last_seen_at");
    const seen = new Set<string>();
    for (const row of rows) {
      const name = "product" in row ? row.product : row.model;
      if (seen.has(name)) continue;
      seen.add(name);
      insert.run(source.id, name, "kind" in row ? row.kind : "model", "org" in row ? row.org : "", archiveId, row.fetchedAt ?? "");
    }
  }

  choices(): HistoryChoice[] {
    const rows = this.db.prepare("SELECT * FROM history_catalog").all() as Array<{ source_id: string; name: string; kind: string; org: string; last_seen_at: string }>;
    return rows.flatMap((row): HistoryChoice[] => {
      const source = sourceById(row.source_id);
      return source && (source.column === "price" || source.column === "rank") ? [{ sourceId: source.id, column: source.column, vendor: source.vendor, sourceLabel: source.label, name: row.name, kind: row.kind, org: row.org, lastSeenAt: row.last_seen_at }] : [];
    }).sort((a, b) => vendorOrder.compare(a.vendor, b.vendor) || a.name.localeCompare(b.name) || a.sourceId.localeCompare(b.sourceId));
  }

  page(source: SourceDef, current: HistoryRow[], name: string, from: string, to: string, limit: number, offset: number) {
    const entry = this.db.prepare("SELECT first_archive_id FROM history_catalog WHERE source_id=? AND name=?").get(source.id, name) as { first_archive_id: number | null } | undefined;
    if (!entry) return { points: [] as StoredSnapshot[], previous: null as StoredSnapshot | null, total: 0, limit, offset, hasMore: false };
    const firstId = entry.first_archive_id;
    const conditions = ["source_id = ?", "id >= ?"];
    const params: Array<string | number> = [source.id, firstId ?? Number.MAX_SAFE_INTEGER];
    if (from) { conditions.push("observed_day >= ?"); params.push(from); }
    if (to) { conditions.push("observed_day <> '' AND observed_day <= ?"); params.push(to); }
    const where = conditions.join(" AND ");
    const count = Number((this.db.prepare("SELECT COUNT(*) AS n FROM row_archive WHERE " + where).get(...params) as { n: number }).n);
    const currentDay = observedDay(current[0]?.fetchedAt ?? "");
    const includeCurrent = current.length > 0 && (!from || (currentDay !== "" && currentDay >= from)) && (!to || (currentDay !== "" && currentDay <= to));
    const total = count + Number(includeCurrent);
    const takeCurrent = includeCurrent && offset === 0;
    const archiveLimit = limit - Number(takeCurrent);
    const archiveOffset = Math.max(0, offset - Number(includeCurrent));
    const archived = this.db.prepare("SELECT id, source_id, archived_at, observed_at, row_ids, payload FROM archive_readable WHERE " + where + " ORDER BY id DESC LIMIT ? OFFSET ?").all(...params, archiveLimit, archiveOffset) as unknown as Archived[];
    const points = archived.reverse().map(toSnapshot);
    if (takeCurrent) points.push({ id: "current-" + source.id, sourceId: source.id, observedAt: current[0].fetchedAt, archivedAt: "", current: true, rows: current });
    let previous: StoredSnapshot | null = null;
    if (points.length && firstId !== null) {
      const oldestId = archived[0]?.id ?? Number.MAX_SAFE_INTEGER;
      const prior = this.db.prepare("SELECT id, source_id, archived_at, observed_at, row_ids, payload FROM archive_readable WHERE source_id=? AND id>=? AND id<? ORDER BY id DESC LIMIT 1").get(source.id, firstId, oldestId) as Archived | undefined;
      if (prior) previous = toSnapshot(prior);
    }
    return { points, previous, total, limit, offset, hasMore: offset + points.length < total };
  }
}

function toSnapshot(entry: Archived): StoredSnapshot {
  return { id: "archive-" + entry.id, sourceId: entry.source_id, observedAt: entry.observed_at, archivedAt: entry.archived_at, current: false, rows: archiveRows<HistoryRow>(entry) };
}
