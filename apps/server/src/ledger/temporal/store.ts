import { archiveRows, type ArchivedRows } from "../archive.js";
import { createHash } from "node:crypto";
import type { DatabaseSync, SQLInputValue } from "node:sqlite";
import { compareEvent, comparePrice, compareRank, sourceById, type CleanedSet, type EventRow, type PriceRow, type RankRow, type SourceDef, type TemporalAnswer, type TemporalEvidence, type TemporalIndexStatus, type TemporalPlan, type AnswerSummary } from "@followup/core";
import { dayEnd, dayOf, dayStart, explicitValidFrom, explicitValidUntil, isoInstant } from "./time.js";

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
      CREATE INDEX IF NOT EXISTS temporal_units_entity ON temporal_units(lower(vendor),kind,product);
      CREATE TABLE IF NOT EXISTS temporal_observations (
        id TEXT PRIMARY KEY,unit_id TEXT NOT NULL,source_id TEXT NOT NULL,observed_at TEXT NOT NULL,
        available_at TEXT NOT NULL,origin TEXT NOT NULL,UNIQUE(unit_id,observed_at)
      );
      CREATE INDEX IF NOT EXISTS temporal_observations_time ON temporal_observations(source_id,observed_at);
      CREATE TABLE IF NOT EXISTS temporal_batches (source_id TEXT NOT NULL,observed_at TEXT NOT NULL,outcome TEXT NOT NULL,PRIMARY KEY(source_id,observed_at));
      CREATE TABLE IF NOT EXISTS temporal_answers (id TEXT PRIMARY KEY,created_at TEXT NOT NULL,payload TEXT NOT NULL,trace TEXT NOT NULL);
      CREATE TABLE IF NOT EXISTS answer_catalog(
        id TEXT PRIMARY KEY,created_at TEXT NOT NULL,day TEXT NOT NULL,query TEXT NOT NULL,
        entity TEXT NOT NULL,vendor TEXT NOT NULL,status TEXT NOT NULL,generation TEXT NOT NULL,favorite INTEGER NOT NULL DEFAULT 0
      );
      CREATE INDEX IF NOT EXISTS answers_created ON answer_catalog(created_at DESC,id DESC);
      CREATE INDEX IF NOT EXISTS answers_day ON answer_catalog(day);
      INSERT INTO settings(key,value) VALUES('temporal_generation','0') ON CONFLICT(key) DO NOTHING;
    `);
    db.function("model_key", { deterministic: true }, (value) => typeof value === "string" ? normalizeModel(value) : "");
    try {
      db.exec("CREATE VIRTUAL TABLE IF NOT EXISTS temporal_fts USING fts5(unit_id UNINDEXED,body,tokenize='trigram')");
      this.searchMode = "fts5";
    } catch { /* 没有 FTS5 的 SQLite 使用实体限定后的正文匹配。 */ }
  }

  initializeAnswers(): void {
    // 旧回答只提取检索目录字段，保留原始回答、模型轨迹和现有收藏。
    this.db.exec(`INSERT OR IGNORE INTO answer_catalog(id,created_at,day,query,entity,vendor,status,generation)
      SELECT id,created_at,date(created_at,'+8 hours'),json_extract(payload,'$.plan.query'),
        json_extract(payload,'$.plan.entity.name'),json_extract(payload,'$.plan.entity.vendor'),
        json_extract(payload,'$.status'),json_extract(payload,'$.generationStatus')
      FROM temporal_answers WHERE id NOT IN (SELECT id FROM answer_catalog) AND json_valid(payload)`);
  }

  initialize(current: Array<{ source: SourceDef; set: CleanedSet }>): void {
    if (this.db.prepare("SELECT 1 FROM settings WHERE key='temporal_index_v1'").get()) return;
    for (const entry of this.db.prepare("SELECT source_id,payload,observed_at,row_ids FROM archive_readable WHERE column_kind IN ('price','rank','event') ORDER BY id").iterate() as Iterable<ArchivedRows & { source_id: string }>) {
      const source = sourceById(entry.source_id);
      if (source) this.backfill(source, archiveRows<AcceptedRow & { fetchedAt?: string }>(entry));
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
    for (const row of rows) {
      const at = row.fetchedAt ?? "";
      if (!isoInstant(at)) continue;
      const values = groups.get(at) ?? [];
      values.push(row);
      groups.set(at, values);
    }
    for (const [at, values] of groups) this.observe(source, { column: source.column, rows: values, rejected: [] } as CleanedSet, at, "", "backfill");
  }

  observe(source: SourceDef, set: CleanedSet, at: string, availableAt = at, origin: TemporalEvidence["origin"] = "collected", complete = true): void {
    if (set.column === "hot" || !isoInstant(at)) return;
    const observedAt = isoInstant(at);
    const rows = set.rows as AcceptedRow[];
    let changed = complete ? Number(this.db.prepare("INSERT INTO temporal_batches VALUES(?,?,'ok') ON CONFLICT(source_id,observed_at) DO NOTHING").run(source.id, observedAt).changes) : 0;
    const unit = this.db.prepare("INSERT INTO temporal_units VALUES(?,?,?,?,?,?,?,?,?) ON CONFLICT(id) DO NOTHING");
    const fts = this.searchMode === "fts5" ? this.db.prepare("INSERT INTO temporal_fts(unit_id,body) VALUES(?,?)") : null;
    const observation = this.db.prepare("INSERT INTO temporal_observations VALUES(?,?,?,?,?,?) ON CONFLICT(unit_id,observed_at) DO NOTHING");
    const available = availableAt ? isoInstant(availableAt) : "";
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
      const price = "product" in row ? { amount: row.amount, currency: row.currency, unit: row.unit, metric: row.metric, tier: row.tier, condition: row.condition, quota: row.quota, ...(row.reset ? { reset: row.reset } : {}) } : null;
      // 不把 brief 等模型概括当作原文送入证据库。
      const content = { title, excerpt, product, price, publishedAt, factKey };
      const versionId = hash(documentId, content);
      const unitId = hash(versionId, factKey);
      const payload = { documentId, versionId, sourceId: source.id, vendor: source.vendor, kind, title, url: canonical, product, factKey, excerpt, publishedAt, validFrom: explicitValidFrom(excerpt, publishedAt || dayOf(observedAt)), price };
      const result = unit.run(unitId, documentId, versionId, source.id, source.vendor, kind, product, `${title}\n${product}\n${excerpt}`, JSON.stringify(payload));
      if (result.changes) fts?.run(unitId, `${title}\n${product}\n${excerpt}`);
      const evidenceId = hash(unitId, observedAt);
      changed += Number(observation.run(evidenceId, unitId, source.id, observedAt, available, origin).changes);
    }
    if (changed) this.db.prepare("UPDATE settings SET value=CAST(value AS INTEGER)+1 WHERE key='temporal_generation'").run();
  }

  recordOutcome(sourceId: string, at: string, outcome: string): void {
    if (isoInstant(at)) this.db.prepare("INSERT INTO temporal_batches VALUES(?,?,?) ON CONFLICT(source_id,observed_at) DO UPDATE SET outcome=excluded.outcome").run(sourceId, isoInstant(at), outcome);
  }

  candidates(names: string[], vendor: string, plan?: TemporalPlan): { items: TemporalEvidence[]; truncated: boolean } {
    if (!names.length) return { items: [], truncated: false };
    const keys = [...new Set(names.map(normalizeModel))];
    const args = [vendor, ...keys, ...names];
    const clauses = names.map(() => "event_mentions(?,u.search_text)=1").join(" OR ");
    const where = ["lower(u.vendor)=lower(?)",
      `((u.kind='price' AND model_key(u.product) IN (${keys.map(() => "?").join(",")})) OR (u.kind<>'price' AND (${clauses})))`];
    if (plan) where.push("u.kind<>'rank'");
    // 先按问法裁掉不可能命中的版本，再执行条数保护。保留区间前的基线和晚采到的生效条款。
    if (plan?.timeBasis === "observed") {
      where.push("o.observed_at<?"); args.push(new Date(dayEnd(plan.to)).toISOString());
    } else if (plan?.timeBasis === "published") {
      where.push("u.kind='event' AND substr(json_extract(u.payload,'$.publishedAt'),1,7) BETWEEN ? AND ?");
      args.push(plan.from.slice(0, 7), plan.to.slice(0, 7));
    }
    const filter = " WHERE " + where.join(" AND ");
    const rows = this.db.prepare(SELECT + filter + " ORDER BY o.observed_at DESC,o.id LIMIT 4001").all(...args) as unknown as StoredEvidence[];
    if (rows.length <= 4000) return { items: rows.map(present), truncated: false };
    if (!plan) return { items: rows.slice(0, 4000).map(present), truncated: true };

    // 高频重复采样时，按版本保留每日首末观测。再优先选区间前最近值、首日最早值和状态日末值。
    // 排序只处理轻量键，入选后才提取原文；原始观测仍全部保留。
    const balanced = this.db.prepare(`WITH days AS (
        SELECT o.unit_id,min(o.observed_at) AS first_at,max(o.observed_at) AS last_at
        FROM temporal_observations o JOIN temporal_units u ON u.id=o.unit_id ${filter}
        GROUP BY o.unit_id,date(o.observed_at,'+8 hours')
      ), edges AS (
        SELECT unit_id,first_at AS at FROM days UNION SELECT unit_id,last_at AS at FROM days
      ), prioritized AS (
        SELECT unit_id,at, CASE WHEN
          at=max(CASE WHEN at<? THEN at END) OVER by_unit OR
          at=min(CASE WHEN at>=? AND at<? THEN at END) OVER by_unit OR
          at=max(CASE WHEN at<? THEN at END) OVER by_unit THEN 0 ELSE 1 END AS priority
        FROM edges WINDOW by_unit AS (PARTITION BY unit_id)
      )
      ${SELECT} WHERE (o.unit_id,o.observed_at) IN (
        SELECT unit_id,at FROM prioritized ORDER BY priority,at DESC,unit_id LIMIT 4000
      ) ORDER BY o.observed_at DESC,o.id`);
    const start = new Date(dayStart(plan.from)).toISOString();
    const picked = balanced.all(...args, start, start, new Date(dayEnd(plan.from)).toISOString(), new Date(dayEnd(plan.stateAt)).toISOString()) as unknown as StoredEvidence[];
    return { items: picked.map(present), truncated: true };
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
  indexInfo() {
    const generation = Number(this.db.prepare("SELECT value FROM settings WHERE key='temporal_generation'").get()!.value);
    return { generation, searchMode: this.searchMode };
  }

  status(): TemporalIndexStatus {
    const count = (table: string) => Number((this.db.prepare("SELECT COUNT(*) AS n FROM " + table).get() as { n: number }).n);
    return { units: count("temporal_units"), observations: count("temporal_observations"), documents: Number((this.db.prepare("SELECT COUNT(DISTINCT document_id) AS n FROM temporal_units").get() as { n: number }).n), ...this.indexInfo() };
  }
  saveAnswer(answer: TemporalAnswer, trace: unknown): void {
    this.db.exec("SAVEPOINT save_answer");
    try {
      this.db.prepare("INSERT INTO temporal_answers VALUES(?,?,?,?)").run(answer.answerId, answer.createdAt, JSON.stringify(answer), JSON.stringify(trace));
      this.db.prepare("INSERT INTO answer_catalog(id,created_at,day,query,entity,vendor,status,generation) VALUES(?,?,?,?,?,?,?,?)")
        .run(answer.answerId, answer.createdAt, dayOf(answer.createdAt), answer.plan.query, answer.plan.entity.name, answer.plan.entity.vendor, answer.status, answer.generationStatus);
      this.db.exec("RELEASE save_answer");
    } catch (error) { this.db.exec("ROLLBACK TO save_answer; RELEASE save_answer"); throw error; }
  }

  answers(filter: { q: string; from: string; to: string; favorite: boolean; limit: number; offset: number }) {
    const { q, from, to, favorite, limit, offset } = filter;
    const where: string[] = [], params: string[] = [];
    if (q) { where.push("instr(lower(query || ' ' || entity || ' ' || vendor),lower(?))>0"); params.push(q); }
    if (from) { where.push("day>=?"); params.push(from); }
    if (to) { where.push("day<=?"); params.push(to); }
    if (favorite) where.push("favorite=1");
    const sql = " FROM answer_catalog" + (where.length ? " WHERE " + where.join(" AND ") : "");
    const total = Number(this.db.prepare("SELECT COUNT(*) n" + sql).get(...params)!.n);
    const rows = this.db.prepare("SELECT id,query,entity,vendor,created_at AS createdAt,status,generation AS generationStatus,favorite" + sql +
      " ORDER BY created_at DESC,id DESC LIMIT ? OFFSET ?").all(...params, limit, offset) as unknown as Array<Omit<AnswerSummary, "favorite"> & { favorite: number }>;
    return { items: rows.map((row) => ({ ...row, favorite: Boolean(row.favorite) })), total, limit, offset };
  }

  isFavorite(id: string) {
    return Boolean(this.db.prepare("SELECT favorite FROM answer_catalog WHERE id=?").get(id)?.favorite);
  }

  favorite(id: string, value: boolean) {
    return Boolean(this.db.prepare("UPDATE answer_catalog SET favorite=? WHERE id=?").run(Number(value), id).changes);
  }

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

export function normalizeModel(value: string) { return value.normalize("NFKC").toLowerCase().replace(/[\s_-]+/gu, "-"); }
