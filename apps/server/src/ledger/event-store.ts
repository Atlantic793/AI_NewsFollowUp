import { archiveRows, type ArchivedRows } from "./archive.js";
import { createHash } from "node:crypto";
import type { DatabaseSync, SQLInputValue } from "node:sqlite";
import { compareEvent, sourceById, type EventType } from "@followup/core";
import type { EventView } from "./store.js";

export interface ArchiveEvent extends EventView { archiveId: number; firstSeenAt: string; lastSeenAt: string; active: boolean }
export interface EventFilter { q?: string; vendor?: string; type?: string; from?: string; to?: string; sourceId?: string; limit?: number; offset?: number; names?: string[] }
interface StoredEvent { id: number; payload: string; first_seen_at: string; last_seen_at: string; active: number }

/** 名称边界保留版本后缀，model-1 不匹配 model-10。中文正文不要求空格。 */
export function eventMentions(name: string, text: string): boolean {
  const normalized = name.normalize("NFKC").trim().toLowerCase();
  if (!normalized) return false;
  const escaped = normalized.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  return new RegExp("(?:^|[^a-z0-9_.-])" + escaped + "(?=$|[^a-z0-9_.-])", "iu").test(text.normalize("NFKC").toLowerCase());
}

export class EventStore {
  constructor(private readonly db: DatabaseSync) {
    db.exec("CREATE TABLE IF NOT EXISTS event_library (id INTEGER PRIMARY KEY AUTOINCREMENT, source_id TEXT NOT NULL, event_key TEXT NOT NULL, vendor TEXT NOT NULL, type TEXT NOT NULL, title TEXT NOT NULL, date TEXT NOT NULL, detail TEXT NOT NULL, brief TEXT NOT NULL, payload TEXT NOT NULL, first_seen_at TEXT NOT NULL, last_seen_at TEXT NOT NULL, active INTEGER NOT NULL DEFAULT 1, UNIQUE(source_id,event_key)); CREATE INDEX IF NOT EXISTS event_library_date ON event_library(date DESC,id DESC); CREATE INDEX IF NOT EXISTS event_library_vendor_date ON event_library(vendor,date DESC,id DESC); CREATE INDEX IF NOT EXISTS event_library_type_date ON event_library(type,date DESC,id DESC); CREATE TABLE IF NOT EXISTS event_revisions (id INTEGER PRIMARY KEY AUTOINCREMENT,event_id INTEGER NOT NULL,content_hash TEXT NOT NULL,observed_at TEXT NOT NULL,payload TEXT NOT NULL,UNIQUE(event_id,content_hash));");
    db.function("event_mentions", { deterministic: true }, (name, text) => typeof name === "string" && typeof text === "string" && eventMentions(name, text) ? 1 : 0);
  }

  initialize(current: EventView[]): void {
    if (this.db.prepare("SELECT 1 FROM settings WHERE key='event_library_v1'").get()) return;
    for (const entry of this.db.prepare("SELECT source_id,payload,observed_at,row_ids FROM archive_readable WHERE column_kind='event' ORDER BY id").iterate() as Iterable<ArchivedRows & { source_id: string }>) {
      this.observe(entry.source_id, archiveRows<EventView>(entry), false);
    }
    this.db.prepare("UPDATE event_library SET active=0").run();
    const bySource = new Map<string, EventView[]>();
    for (const row of current) { const rows = bySource.get(row.sourceId) ?? []; rows.push(row); bySource.set(row.sourceId, rows); }
    for (const [sourceId, rows] of bySource) this.observe(sourceId, rows);
    this.db.prepare("INSERT INTO settings(key,value) VALUES('event_library_v1','1')").run();
  }

  observe(sourceId: string, rows: EventView[], active = true): void {
    this.db.prepare("UPDATE event_library SET active=0 WHERE source_id=?").run(sourceId);
    const upsert = this.db.prepare("INSERT INTO event_library(source_id,event_key,vendor,type,title,date,detail,brief,payload,first_seen_at,last_seen_at,active) VALUES(?,?,?,?,?,?,?,?,?,?,?,?) ON CONFLICT(source_id,event_key) DO UPDATE SET type=excluded.type,title=excluded.title,date=excluded.date,detail=excluded.detail,brief=excluded.brief,payload=excluded.payload,last_seen_at=excluded.last_seen_at,active=excluded.active RETURNING id");
    const revision = this.db.prepare("INSERT INTO event_revisions(event_id,content_hash,observed_at,payload) VALUES(?,?,?,?) ON CONFLICT(event_id,content_hash) DO NOTHING");
    for (const row of rows) {
      const payload = JSON.stringify(row);
      const id = Number((upsert.get(sourceId, compareEvent(row).key, sourceById(sourceId)?.vendor ?? row.vendor ?? "", row.type, row.title, row.date, row.detail, row.brief, payload, row.fetchedAt ?? "", row.fetchedAt ?? "", Number(active)) as { id: number }).id);
      const hash = createHash("sha256").update(JSON.stringify([row.type, row.title, row.date, row.detail, row.url, row.excerpt])).digest("hex");
      revision.run(id, hash, row.fetchedAt ?? "", payload);
    }
  }

  list(filter: EventFilter = {}) {
    const limit = filter.limit ?? 30;
    const offset = filter.offset ?? 0;
    const where = this.where(filter);
    const total = Number((this.db.prepare("SELECT COUNT(*) AS n FROM event_library" + where.sql).get(...where.params) as { n: number }).n);
    const rows = this.db.prepare("SELECT id,payload,first_seen_at,last_seen_at,active FROM event_library" + where.sql + " ORDER BY date DESC,id DESC LIMIT ? OFFSET ?").all(...where.params, limit, offset) as unknown as StoredEvent[];
    const vendors = (this.db.prepare("SELECT DISTINCT vendor FROM event_library ORDER BY vendor").all() as { vendor: string }[]).map((row) => row.vendor);
    return { items: rows.map(present), total, limit, offset, vendors };
  }

  index(): Array<{ vendor: string; title: string; detail: string; brief: string; lastSeenAt: string }> {
    return this.db.prepare("SELECT vendor,title,detail,brief,last_seen_at AS lastSeenAt FROM event_library WHERE type <> 'status'").all() as unknown as Array<{ vendor: string; title: string; detail: string; brief: string; lastSeenAt: string }>;
  }

  detail(id: number) {
    const row = this.db.prepare("SELECT id,payload,first_seen_at,last_seen_at,active FROM event_library WHERE id=?").get(id) as StoredEvent | undefined;
    if (!row) return null;
    const revisions = (this.db.prepare("SELECT observed_at,payload FROM event_revisions WHERE event_id=? ORDER BY id").all(id) as { observed_at: string; payload: string }[]).map((revision) => ({ observedAt: revision.observed_at, row: JSON.parse(revision.payload) as EventView }));
    return { event: present(row), revisions };
  }

  private where(filter: EventFilter): { sql: string; params: SQLInputValue[] } {
    const clauses: string[] = [];
    const params: SQLInputValue[] = [];
    if (filter.q) { clauses.push("instr(lower(title || ' ' || detail || ' ' || brief),?) > 0"); params.push(filter.q.toLowerCase()); }
    for (const [field, value] of [["vendor", filter.vendor], ["type", filter.type], ["source_id", filter.sourceId]] as const) {
      if (value) { clauses.push(field + "=?"); params.push(value); }
    }
    if (filter.from) { clauses.push("date>=?"); params.push(filter.from); }
    if (filter.to) { clauses.push("date<=?"); params.push(filter.to); }
    if (filter.names?.length) {
      clauses.push("(" + filter.names.map(() => "event_mentions(?,title || ' ' || detail || ' ' || brief)=1").join(" OR ") + ")");
      params.push(...filter.names);
    }
    return { sql: clauses.length ? " WHERE " + clauses.join(" AND ") : "", params };
  }
}

function present(row: StoredEvent): ArchiveEvent {
  return { ...JSON.parse(row.payload) as EventView, archiveId: Number(row.id), firstSeenAt: row.first_seen_at, lastSeenAt: row.last_seen_at, active: Boolean(row.active) };
}

export const EVENT_TYPES: readonly EventType[] = ["news", "release", "status", "incident", "cn_access"];
