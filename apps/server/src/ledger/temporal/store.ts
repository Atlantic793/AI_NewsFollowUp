import { createHash } from "node:crypto";
import type { DatabaseSync, SQLInputValue } from "node:sqlite";
import { compareEvent, comparePrice, compareRank, sourceById, type CleanedSet, type EventRow, type PriceRow, type RankRow, type SourceDef, type TemporalAnswer, type TemporalEvidence, type TemporalIndexStatus } from "@followup/core";
import { dayOf, explicitValidFrom, explicitValidUntil, isoInstant } from "./time.js";

const hash = (...parts: unknown[]) => createHash("sha256").update(JSON.stringify(parts)).digest("hex");
type AcceptedRow = PriceRow | RankRow | EventRow;
interface StoredEvidence { id: string; observed_at: string; available_at: string; origin: TemporalEvidence["origin"]; payload: string }
const SELECT = "SELECT o.id,o.observed_at,o.available_at,o.origin,u.payload FROM temporal_observations o JOIN temporal_units u ON u.id=o.unit_id";

/** 派生索引只接受已入库快照；候选核验表不会进入此处。 */
export class TemporalStore {
  private searchMode: "fts5" | "text" = "text";
  constructor(private readonly db: DatabaseSync) {
    db.exec(`
      CREATE TABLE IF NOT EXISTS temporal_units (
        id TEXT PRIMARY KEY,document_id TEXT NOT NULL,version_id TEXT NOT NULL,source_id TEXT NOT NULL,
        vendor TEXT NOT NULL,kind TEXT NOT NULL,product TEXT NOT NULL,search_text TEXT NOT NULL,payload TEXT NOT NULL
      );
      CREATE INDEX IF NOT EXISTS temporal_units_source ON temporal_units(source_id,document_id);
      CREATE TABLE IF NOT EXISTS temporal_observations (
        id TEXT PRIMARY KEY,unit_id TEXT NOT NULL,source_id TEXT NOT NULL,observed_at TEXT NOT NULL,
        available_at TEXT NOT NULL,origin TEXT NOT NULL,UNIQUE(unit_id,observed_at)
      );
      CREATE INDEX IF NOT EXISTS temporal_observations_time ON temporal_observations(source_id,observed_at);
      CREATE TABLE IF NOT EXISTS temporal_batches (source_id TEXT NOT NULL,observed_at TEXT NOT NULL,outcome TEXT NOT NULL,PRIMARY KEY(source_id,observed_at));
      CREATE TABLE IF NOT EXISTS temporal_answers (id TEXT PRIMARY KEY,created_at TEXT NOT NULL,payload TEXT NOT NULL,trace TEXT NOT NULL);
      INSERT INTO settings(key,value) VALUES('temporal_generation','0') ON CONFLICT(key) DO NOTHING;
    `);
    try {
      db.exec("CREATE VIRTUAL TABLE IF NOT EXISTS temporal_fts USING fts5(unit_id UNINDEXED,body,tokenize='trigram')");
      this.searchMode = "fts5";
    } catch { /* 没有 FTS5 的 SQLite 使用实体限定后的正文匹配。 */ }
  }

  initialize(current: Array<{ source: SourceDef; set: CleanedSet }>): void {
    if (this.db.prepare("SELECT 1 FROM settings WHERE key='temporal_index_v1'").get()) return;
    for (const entry of this.db.prepare("SELECT source_id,payload FROM row_archive WHERE column_kind IN ('price','rank','event') ORDER BY id").iterate() as Iterable<{ source_id: string; payload: string }>) {
      const source = sourceById(entry.source_id);
      if (source) this.backfill(source, JSON.parse(entry.payload) as Array<AcceptedRow & { fetchedAt?: string }>);
    }
    // 兼容只剩事件修订而旧 row_archive 不完整的数据库。
    for (const entry of this.db.prepare("SELECT l.source_id,r.observed_at,r.payload FROM event_revisions r JOIN event_library l ON l.id=r.event_id ORDER BY r.id").iterate() as Iterable<{ source_id: string; observed_at: string; payload: string }>) {
      const source = sourceById(entry.source_id);
      if (source) this.observe(source, { column: "event", rows: [JSON.parse(entry.payload) as EventRow], rejected: [] }, entry.observed_at, "", "backfill", false);
    }
    for (const { source, set } of current) this.backfill(source, set.rows as Array<AcceptedRow & { fetchedAt?: string }>);
    this.db.prepare("INSERT INTO settings(key,value) VALUES('temporal_index_v1','1')").run();
  }

  private backfill(source: SourceDef, rows: Array<AcceptedRow & { fetchedAt?: string }>): void {
    const groups = new Map<string, AcceptedRow[]>();
    for (const row of rows) { const at = row.fetchedAt ?? ""; if (isoInstant(at)) groups.set(at, [...(groups.get(at) ?? []), row]); }
    for (const [at, values] of groups) this.observe(source, { column: source.column, rows: values, rejected: [] } as CleanedSet, at, "", "backfill");
  }

  observe(source: SourceDef, set: CleanedSet, at: string, availableAt = at, origin: TemporalEvidence["origin"] = "collected", complete = true): void {
    if (set.column === "hot" || !isoInstant(at)) return;
    const observedAt = isoInstant(at);
    const rows = set.rows as AcceptedRow[];
    let changed = complete ? Number(this.db.prepare("INSERT INTO temporal_batches VALUES(?,?,'ok') ON CONFLICT(source_id,observed_at) DO NOTHING").run(source.id, observedAt).changes) : 0;
    for (const row of rows) {
      const excerpt = row.excerpt?.trim();
      if (!excerpt) continue;
      const kind = set.column;
      const product = "product" in row ? row.product : "model" in row ? row.model : "";
      const title = "title" in row ? row.title : product + " · " + source.label;
      const url = "url" in row ? row.url : source.page;
      let canonical = url;
      try { const parsed = new URL(url); parsed.hash = ""; canonical = parsed.href; } catch { canonical = source.page; }
      const eventKey = "title" in row ? compareEvent(row).key : "";
      // 聚合页中的多则事件不能因链接相同而合并成同一个文档。
      const eventDiscriminator = "title" in row && (canonical === source.page || canonical === source.url || !row.url) ? eventKey : "";
      const documentId = hash(source.id, canonical, eventDiscriminator);
      const factKey = "product" in row ? comparePrice(row).key : "model" in row ? compareRank(row).key : eventKey;
      const publishedAt = "date" in row ? row.date : "";
      const price = "product" in row ? { amount: row.amount, currency: row.currency, unit: row.unit, metric: row.metric, tier: row.tier, condition: row.condition, quota: row.quota } : null;
      // 不把 brief 等模型概括当作原文送入证据库。
      const content = { title, excerpt, product, price, publishedAt, factKey };
      const versionId = hash(documentId, content);
      const unitId = hash(versionId, factKey);
      const payload = { documentId, versionId, sourceId: source.id, vendor: source.vendor, kind, title, url: canonical, product, factKey, excerpt, publishedAt, validFrom: explicitValidFrom(excerpt, publishedAt || dayOf(observedAt)), price };
      const result = this.db.prepare("INSERT INTO temporal_units VALUES(?,?,?,?,?,?,?,?,?) ON CONFLICT(id) DO NOTHING").run(unitId, documentId, versionId, source.id, source.vendor, kind, product, `${title}\n${product}\n${excerpt}`, JSON.stringify(payload));
      if (result.changes && this.searchMode === "fts5") this.db.prepare("INSERT INTO temporal_fts(unit_id,body) VALUES(?,?)").run(unitId, `${title}\n${product}\n${excerpt}`);
      const evidenceId = hash(unitId, observedAt);
      changed += Number(this.db.prepare("INSERT INTO temporal_observations VALUES(?,?,?,?,?,?) ON CONFLICT(unit_id,observed_at) DO NOTHING").run(evidenceId, unitId, source.id, observedAt, availableAt ? isoInstant(availableAt) : "", origin).changes);
    }
    if (changed) this.db.prepare("UPDATE settings SET value=CAST(value AS INTEGER)+1 WHERE key='temporal_generation'").run();
  }

  recordOutcome(sourceId: string, at: string, outcome: string): void {
    if (isoInstant(at)) this.db.prepare("INSERT INTO temporal_batches VALUES(?,?,?) ON CONFLICT(source_id,observed_at) DO UPDATE SET outcome=excluded.outcome").run(sourceId, isoInstant(at), outcome);
  }

  candidates(names: string[], vendor: string): { items: TemporalEvidence[]; truncated: boolean } {
    const clauses = names.map(() => "event_mentions(?,u.search_text)=1").join(" OR ");
    const rows = this.db.prepare(SELECT + ` WHERE lower(u.vendor)=lower(?) AND (${clauses}) ORDER BY o.observed_at DESC,o.id LIMIT 4001`).all(vendor, ...names) as unknown as StoredEvidence[];
    return { items: rows.slice(0, 4000).map(present), truncated: rows.length > 4000 };
  }

  keywordMatches(terms: string[]): Set<string> {
    if (this.searchMode !== "fts5") return new Set();
    const usable = [...new Set(terms.filter((word) => Array.from(word).length >= 3))];
    if (!usable.length) return new Set();
    const query = usable.map((word) => '"' + word.replaceAll('"', '""') + '"').join(" OR ");
    return new Set((this.db.prepare("SELECT unit_id FROM temporal_fts WHERE temporal_fts MATCH ? LIMIT 1000").all(query) as { unit_id: string }[]).map((x) => x.unit_id));
  }

  textMatches(evidence: TemporalEvidence, terms: string[], fts: Set<string>): boolean {
    const unitId = hash(evidence.versionId, evidence.factKey);
    const body = `${evidence.title}\n${evidence.excerpt}`.normalize("NFKC").toLowerCase();
    return fts.has(unitId) || terms.some((term) => body.includes(term.toLowerCase()));
  }

  evidence(id: string): TemporalEvidence | null {
    const row = this.db.prepare(SELECT + " WHERE o.id=?").get(id) as StoredEvidence | undefined;
    return row ? present(row) : null;
  }
  failures(sourceIds: string[], from: string, until: string): number {
    if (!sourceIds.length) return 0;
    const params: SQLInputValue[] = [...sourceIds, from, until];
    return Number((this.db.prepare(`SELECT COUNT(*) AS n FROM temporal_batches WHERE source_id IN (${sourceIds.map(() => "?").join(",")}) AND outcome<>'ok' AND observed_at>=? AND observed_at<?`).get(...params) as { n: number }).n);
  }
  latestBatch(sourceId: string, until: string): string {
    return (this.db.prepare("SELECT observed_at FROM temporal_batches WHERE source_id=? AND outcome='ok' AND observed_at<? ORDER BY observed_at DESC LIMIT 1").get(sourceId, until) as { observed_at: string } | undefined)?.observed_at ?? "";
  }
  status(): TemporalIndexStatus {
    const count = (table: string) => Number((this.db.prepare("SELECT COUNT(*) AS n FROM " + table).get() as { n: number }).n);
    return { units: count("temporal_units"), observations: count("temporal_observations"), documents: Number((this.db.prepare("SELECT COUNT(DISTINCT document_id) AS n FROM temporal_units").get() as { n: number }).n), searchMode: this.searchMode, generation: Number((this.db.prepare("SELECT value FROM settings WHERE key='temporal_generation'").get() as { value: string }).value) };
  }
  saveAnswer(answer: TemporalAnswer, trace: unknown): void { this.db.prepare("INSERT INTO temporal_answers VALUES(?,?,?,?)").run(answer.answerId, answer.createdAt, JSON.stringify(answer), JSON.stringify(trace)); }
  answer(id: string): TemporalAnswer | null { const row = this.db.prepare("SELECT payload FROM temporal_answers WHERE id=?").get(id) as { payload: string } | undefined; return row ? JSON.parse(row.payload) as TemporalAnswer : null; }
}

function present(row: StoredEvidence): TemporalEvidence {
  const evidence = { ...JSON.parse(row.payload), id: row.id, observedAt: row.observed_at, availableAt: row.available_at, origin: row.origin } as TemporalEvidence;
  evidence.sourceUrl = sourceById(evidence.sourceId)?.page ?? evidence.url;
  // 日期解释为派生字段，读取时统一更新，旧索引无需改写证据身份或历史回答。
  // 同一价目片段可能同时写两种价格；优先用结构化条件定位该行适用期。
  const reference = evidence.publishedAt || dayOf(evidence.observedAt);
  const condition = evidence.price?.condition ?? "";
  const terms = condition && (explicitValidFrom(condition, reference) || explicitValidUntil(condition)) ? condition : evidence.excerpt;
  evidence.validFrom = explicitValidFrom(terms, reference);
  evidence.validUntil = explicitValidUntil(terms);
  return evidence;
}
