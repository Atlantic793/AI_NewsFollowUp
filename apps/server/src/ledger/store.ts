import { mkdirSync } from "node:fs";
import path from "node:path";
import { DatabaseSync } from "node:sqlite";
import { bad } from "../http-error.js";
import { appendArchive, archiveRows, type ArchivedRows } from "./archive.js";
import { HistoryStore, observedDay } from "./history-store.js";
import { EventStore, type EventFilter } from "./event-store.js";
import { ReviewStore, snapshotFingerprint, type ReviewStatus } from "./review-store.js";
import { TemporalStore } from "./temporal/store.js";
import {
  SOURCES,
  comparable,
  diffRows,
  sourceById,
  type CleanedSet,
  type ColumnKind,
  type EventRow,
  type HotRow,
  type PriceRow,
  type Provenance,
  type RankRow,
  type Rejected,
  type SourceDef,
} from "@followup/core";

const SCHEMA = 8;
const SAMPLES_PER_REASON = 3;

export type RunStatus = "ok" | "没抽出" | "skipped" | "failed";

export interface RunRecord {
  durationMs?: number | null;
  failureKind?: "network" | "access" | "parse" | "policy" | "credentials" | "";
  sourceId: string;
  startedAt: string;
  status: RunStatus;
  httpStatus: number | null;
  error: string;
  bytes: number;
  hash: string;
  rawPath: string;
  extracted: number;
  cleaned: number;
  stored: number;
  changed: number;
  rejected: number;
  reasons: Record<string, number>;
  llmDrafts: number;
  llmKept: number;
  llmDropped: number;
}

export interface SourceView {
  id: string;
  vendor: string;
  label: string;
  column: ColumnKind;
  url: string;
  page: string;
  enabled: boolean;
  needs: string;
  run: RunRecord | null;
  lastSuccessAt: string;
  retryable: boolean;
}

export interface PriceView extends PriceRow { id: number; sourceId: string; vendor: string; page: string; fetchedAt: string }
export interface RankView extends RankRow { id: number; sourceId: string; board: string; page: string; fetchedAt: string }
export interface HotView extends HotRow { id: number; sourceId: string; site: string; fetchedAt: string }
export interface EventView extends EventRow { id: number; sourceId: string; vendor: string; basis: "official"; fetchedAt: string }

export interface DiffView {
  id: number;
  sourceId: string;
  column: ColumnKind;
  vendor: string;
  rowKey: string;
  label: string;
  field: string;
  oldValue: string;
  newValue: string;
  fetchedAt: string;
  reviewStatus: "unreviewed" | "confirmed" | "ignored";
}

export interface StoredSnapshot {
  id: string;
  sourceId: string;
  observedAt: string;
  archivedAt: string;
  current: boolean;
  rows: Array<PriceView | RankView>;
}

type Raw = Record<string, string | number | null>;

const text = (value: string | number | null | undefined) => (value === null || value === undefined ? "" : String(value));

export class LedgerStore {
  private readonly db: DatabaseSync;
  private readonly historyStore: HistoryStore;
  private readonly eventStore: EventStore;
  private readonly reviewStore: ReviewStore;
  readonly temporal: TemporalStore;
  private revision = 0;

  /** 本连接在变更时显式失效；其他连接提交后由 SQLite 提供新版本号。 */
  profileVersion() {
    const external = this.db.prepare("PRAGMA data_version").get() as { data_version: number };
    return this.revision + ":" + external.data_version;
  }

  constructor(file: string) {
    mkdirSync(path.dirname(file), { recursive: true });
    this.db = new DatabaseSync(file);
    this.db.exec("PRAGMA busy_timeout = 3000");
    this.db.exec(`
      CREATE TABLE IF NOT EXISTS sources (id TEXT PRIMARY KEY, enabled INTEGER NOT NULL);
      CREATE TABLE IF NOT EXISTS runs (
        id INTEGER PRIMARY KEY AUTOINCREMENT, source_id TEXT NOT NULL, started_at TEXT NOT NULL, status TEXT NOT NULL,
        http_status INTEGER, error TEXT NOT NULL, bytes INTEGER NOT NULL, content_hash TEXT NOT NULL, raw_path TEXT NOT NULL,
        extracted INTEGER NOT NULL, cleaned INTEGER NOT NULL, stored INTEGER NOT NULL, changed INTEGER NOT NULL,
        rejected INTEGER NOT NULL, reasons TEXT NOT NULL,
        llm_drafts INTEGER NOT NULL DEFAULT 0, llm_kept INTEGER NOT NULL DEFAULT 0, llm_dropped INTEGER NOT NULL DEFAULT 0
      );
      CREATE TABLE IF NOT EXISTS rejects (
        id INTEGER PRIMARY KEY AUTOINCREMENT, source_id TEXT NOT NULL, reason TEXT NOT NULL, excerpt TEXT NOT NULL
      );
      CREATE TABLE IF NOT EXISTS prices (
        id INTEGER PRIMARY KEY AUTOINCREMENT, source_id TEXT NOT NULL, kind TEXT NOT NULL, product TEXT NOT NULL, tier TEXT NOT NULL,
        metric TEXT NOT NULL, condition TEXT NOT NULL, price TEXT NOT NULL, amount REAL, currency TEXT NOT NULL, unit TEXT NOT NULL,
        quota TEXT NOT NULL, reset_rule TEXT NOT NULL, fetched_at TEXT NOT NULL, excerpt TEXT NOT NULL, brief TEXT NOT NULL DEFAULT ''
      );
      CREATE TABLE IF NOT EXISTS ranks (
        id INTEGER PRIMARY KEY AUTOINCREMENT, source_id TEXT NOT NULL, rank_no INTEGER NOT NULL, model TEXT NOT NULL, org TEXT NOT NULL,
        score TEXT NOT NULL, score_value REAL NOT NULL, votes TEXT NOT NULL, board_date TEXT NOT NULL, basis TEXT NOT NULL DEFAULT 'printed', fetched_at TEXT NOT NULL, excerpt TEXT NOT NULL, brief TEXT NOT NULL DEFAULT ''
      );
      CREATE TABLE IF NOT EXISTS hot (
        id INTEGER PRIMARY KEY AUTOINCREMENT, source_id TEXT NOT NULL, rank_no INTEGER NOT NULL, title TEXT NOT NULL, url TEXT NOT NULL,
        heat TEXT NOT NULL, summary TEXT NOT NULL, fetched_at TEXT NOT NULL, excerpt TEXT NOT NULL, brief TEXT NOT NULL DEFAULT ''
      );
      CREATE TABLE IF NOT EXISTS events (
        id INTEGER PRIMARY KEY AUTOINCREMENT, source_id TEXT NOT NULL, type TEXT NOT NULL, title TEXT NOT NULL, date TEXT NOT NULL,
        detail TEXT NOT NULL, url TEXT NOT NULL, fetched_at TEXT NOT NULL, excerpt TEXT NOT NULL, brief TEXT NOT NULL DEFAULT ''
      );
      CREATE TABLE IF NOT EXISTS diffs (
        id INTEGER PRIMARY KEY AUTOINCREMENT, source_id TEXT NOT NULL, column_kind TEXT NOT NULL, row_key TEXT NOT NULL, label TEXT NOT NULL,
        field TEXT NOT NULL, old_value TEXT NOT NULL, new_value TEXT NOT NULL, fetched_at TEXT NOT NULL
      );
      CREATE TABLE IF NOT EXISTS row_archive (
        id INTEGER PRIMARY KEY AUTOINCREMENT, source_id TEXT NOT NULL, column_kind TEXT NOT NULL, archived_at TEXT NOT NULL, payload TEXT NOT NULL
      );
      CREATE TABLE IF NOT EXISTS watches (name TEXT PRIMARY KEY, created_at TEXT NOT NULL);
      CREATE TABLE IF NOT EXISTS settings (key TEXT PRIMARY KEY, value TEXT NOT NULL);
    `);
    this.ensureColumn("ranks", "basis", "TEXT NOT NULL DEFAULT 'printed'");
    this.ensureColumn("prices", "brief", "TEXT NOT NULL DEFAULT ''");
    this.ensureColumn("prices", "comparison", "TEXT NOT NULL DEFAULT ''");
    this.ensureColumn("ranks", "brief", "TEXT NOT NULL DEFAULT ''");
    this.ensureColumn("hot", "brief", "TEXT NOT NULL DEFAULT ''");
    this.ensureColumn("events", "brief", "TEXT NOT NULL DEFAULT ''");
    this.ensureColumn("runs", "llm_drafts", "INTEGER NOT NULL DEFAULT 0");
    this.ensureColumn("runs", "llm_kept", "INTEGER NOT NULL DEFAULT 0");
    this.ensureColumn("runs", "llm_dropped", "INTEGER NOT NULL DEFAULT 0");
    for (const table of ["prices", "ranks", "hot", "events"]) this.ensureColumn(table, "provenance", "TEXT NOT NULL DEFAULT ''");
    this.ensureColumn("runs", "duration_ms", "INTEGER");
    this.ensureColumn("runs", "failure_kind", "TEXT NOT NULL DEFAULT ''");
    this.ensureColumn("row_archive", "observed_at", "TEXT NOT NULL DEFAULT ''");
    this.ensureColumn("row_archive", "observed_day", "TEXT NOT NULL DEFAULT ''");
    this.ensureColumn("row_archive", "content_hash", "TEXT");
    this.ensureColumn("row_archive", "reused_from", "INTEGER");
    this.ensureColumn("row_archive", "row_ids", "TEXT");
    this.db.exec(`
      CREATE INDEX IF NOT EXISTS prices_by_product ON prices(source_id,product);
      CREATE INDEX IF NOT EXISTS archive_versions ON row_archive(source_id,content_hash) WHERE reused_from IS NULL AND content_hash IS NOT NULL;
      CREATE VIEW IF NOT EXISTS archive_readable AS
        SELECT a.id,a.source_id,a.column_kind,a.observed_at,a.observed_day,a.archived_at,a.row_ids,
          CASE WHEN a.reused_from IS NULL THEN a.payload ELSE original.payload END AS payload
        FROM row_archive a LEFT JOIN row_archive original ON original.id=a.reused_from AND original.source_id=a.source_id;
    `);
    this.ensureColumn("diffs", "before_json", "TEXT NOT NULL DEFAULT 'null'");
    this.ensureColumn("diffs", "after_json", "TEXT NOT NULL DEFAULT 'null'");
    this.ensureColumn("diffs", "review_status", "TEXT NOT NULL DEFAULT 'unreviewed'");
    this.db.exec("CREATE INDEX IF NOT EXISTS runs_source_latest ON runs(source_id,id DESC); CREATE INDEX IF NOT EXISTS runs_source_success ON runs(source_id,id DESC) WHERE status='ok'; CREATE INDEX IF NOT EXISTS archive_source_id ON row_archive(source_id,id); CREATE INDEX IF NOT EXISTS archive_source_day ON row_archive(source_id,observed_day,id); CREATE INDEX IF NOT EXISTS diffs_column_time ON diffs(column_kind,fetched_at,id); CREATE INDEX IF NOT EXISTS diffs_time ON diffs(fetched_at,id); CREATE INDEX IF NOT EXISTS rejects_source ON rejects(source_id); CREATE TABLE IF NOT EXISTS model_aliases (profile_id TEXT NOT NULL,alias TEXT NOT NULL,normalized_alias TEXT NOT NULL UNIQUE,PRIMARY KEY(profile_id,alias));");
    for (const table of ["prices", "ranks", "hot", "events"]) this.db.exec("CREATE INDEX IF NOT EXISTS " + table + "_source ON " + table + "(source_id)");
    const insert = this.db.prepare("INSERT INTO sources (id, enabled) VALUES (?, ?) ON CONFLICT(id) DO NOTHING");
    for (const source of SOURCES) insert.run(source.id, source.enabled ? 1 : 0);
    this.historyStore = new HistoryStore(this.db);
    this.eventStore = new EventStore(this.db);
    this.reviewStore = new ReviewStore(this.db);
    this.temporal = new TemporalStore(this.db);
    this.db.exec("SAVEPOINT migrate_insights");
    try {
      if (!this.setting("history_index_v1", false)) this.historyStore.initialize(SOURCES.filter((source) => source.column === "price" || source.column === "rank").map((source) => ({ source, rows: source.column === "price" ? this.prices(source.id) : this.ranks(source.id) })));
      if (!this.setting("event_library_v1", false)) this.eventStore.initialize(this.events());
      if (!this.setting("temporal_index_v1", false)) this.temporal.initialize(SOURCES.filter((source) => source.column !== "hot").map((source) => ({ source, set: this.cleanedOf(source) })));
      this.temporal.initializeAnswers();
      this.db.exec(`PRAGMA user_version = ${SCHEMA}`);
      this.db.exec("RELEASE migrate_insights");
    } catch (error) { this.db.exec("ROLLBACK TO migrate_insights; RELEASE migrate_insights"); this.db.close(); throw error; }
  }

  private ensureColumn(table: string, name: string, definition: string): void {
    const columns = this.db.prepare(`PRAGMA table_info(${table})`).all() as Array<{ name: string }>;
    if (!columns.some((column) => column.name === name)) this.db.exec(`ALTER TABLE ${table} ADD COLUMN ${name} ${definition}`);
  }

  sources(): SourceView[] {
    const enabled = new Map((this.db.prepare("SELECT id, enabled FROM sources").all() as Raw[]).map((row) => [text(row.id), Number(row.enabled) === 1]));
    const runs = new Map((this.db.prepare("SELECT r.* FROM sources s JOIN runs r ON r.id=(SELECT id FROM runs WHERE source_id=s.id ORDER BY id DESC LIMIT 1)").all() as Raw[]).map((row) => [text(row.source_id), mapRun(row)]));
    const successes = new Map((this.db.prepare("SELECT r.source_id,r.started_at FROM sources s JOIN runs r ON r.id=(SELECT id FROM runs WHERE source_id=s.id AND status='ok' ORDER BY id DESC LIMIT 1)").all() as Raw[]).map((row) => [text(row.source_id), text(row.started_at)]));
    return SOURCES.map((source) => ({
      id: source.id,
      vendor: source.vendor,
      label: source.label,
      column: source.column,
      url: source.url,
      page: source.page,
      enabled: enabled.get(source.id) ?? source.enabled,
      needs: source.needs ?? "",
      run: runs.get(source.id) ?? null,
      lastSuccessAt: successes.get(source.id) ?? "",
      retryable: isNetworkFailure(runs.get(source.id) ?? null),
    }));
  }

  setEnabled(id: string, enabled: boolean): void {
    this.db.prepare("UPDATE sources SET enabled = ? WHERE id = ?").run(enabled ? 1 : 0, id);
  }

  recordRun(run: RunRecord, rejected: readonly Rejected[]): void {
    this.temporal.recordOutcome(run.sourceId, run.startedAt, run.status);
    this.db.prepare(`INSERT INTO runs (source_id, started_at, status, http_status, error, bytes, content_hash, raw_path,
      extracted, cleaned, stored, changed, rejected, reasons, llm_drafts, llm_kept, llm_dropped, duration_ms, failure_kind) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`)
      .run(run.sourceId, run.startedAt, run.status, run.httpStatus, run.error, run.bytes, run.hash, run.rawPath,
        run.extracted, run.cleaned, run.stored, run.changed, run.rejected, JSON.stringify(run.reasons), run.llmDrafts, run.llmKept, run.llmDropped, run.durationMs ?? null, run.failureKind ?? "");
    this.db.prepare("DELETE FROM rejects WHERE source_id = ?").run(run.sourceId);
    const insert = this.db.prepare("INSERT INTO rejects (source_id, reason, excerpt) VALUES (?, ?, ?)");
    const kept = new Map<string, number>();
    for (const item of rejected) {
      const count = kept.get(item.reason) ?? 0;
      if (count >= SAMPLES_PER_REASON) continue;
      kept.set(item.reason, count + 1);
      insert.run(run.sourceId, item.reason, item.excerpt);
    }
  }

  rejects(sourceId: string): Rejected[] {
    return (this.db.prepare("SELECT reason, excerpt FROM rejects WHERE source_id = ? ORDER BY id").all(sourceId) as Raw[])
      .map((row) => ({ reason: text(row.reason), excerpt: text(row.excerpt) }));
  }

  snapshot(source: SourceDef): CleanedSet {
    return this.cleanedOf(source);
  }

  /** 把这个来源的旧行换成这一轮清洗后的行，返回记下的变化条数。第一次入库只当基线，不记变化。 */
  replace(source: SourceDef, set: CleanedSet, fetchedAt: string, unchanged = false, availableAt = fetchedAt): number {
    const before = this.cleanedOf(source);
    const removals = set.column === "price" || set.column === "rank";
    const diffs = unchanged || before.rows.length === 0 ? [] : diffRows(comparable(before), comparable(set), removals);
    this.db.exec("SAVEPOINT replace_rows");
    try {
      if (before.rows.length > 0) {
        const observedAt = (before.rows[0] as PriceView | RankView | EventView | HotView).fetchedAt ?? "";
        const archive = appendArchive(this.db, source, before.rows, observedAt, observedDay(observedAt), fetchedAt);
        if (source.column === "price" || source.column === "rank") this.historyStore.observe(source, before.rows as Array<PriceView | RankView>, Number(archive.lastInsertRowid));
      }
      this.clear(source);
      this.insertRows(source.id, set, fetchedAt);
      if (source.column === "price" || source.column === "rank") this.historyStore.observe(source, source.column === "price" ? this.prices(source.id) : this.ranks(source.id));
      if (source.column === "event") this.eventStore.observe(source.id, this.events(source.id));
      this.temporal.observe(source, set, fetchedAt, availableAt);
      const beforeRows = new Map(comparable(before).map((row, index) => [row.key, before.rows[index]]));
      const afterRows = new Map(comparable(set).map((row, index) => [row.key, set.rows[index]]));
      const insert = this.db.prepare(`INSERT INTO diffs (source_id, column_kind, row_key, label, field, old_value, new_value, fetched_at, before_json, after_json)
        VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`);
      for (const diff of diffs) insert.run(source.id, source.column, diff.key, diff.label, diff.field, diff.oldValue, diff.newValue, fetchedAt, JSON.stringify(beforeRows.get(diff.key) ?? null), JSON.stringify(afterRows.get(diff.key) ?? null));
      this.reviewStore.supersede(source.id, fetchedAt);
      this.db.exec("RELEASE replace_rows");
    } catch (error) {
      this.db.exec("ROLLBACK TO replace_rows; RELEASE replace_rows");
      throw error;
    }
    return diffs.length;
  }

  clear(source: SourceDef): void {
    if (source.column !== "hot") this.revision++;
    this.db.prepare(`DELETE FROM ${tableFor(source.column)} WHERE source_id = ?`).run(source.id);
  }

  /** 这个来源当前还留着多少行。解析失败时用来判断要不要告诉用户「上次的还在」。 */
  count(source: SourceDef): number {
    const row = this.db.prepare(`SELECT COUNT(*) AS n FROM ${tableFor(source.column)} WHERE source_id = ?`).get(source.id) as { n: number };
    return Number(row.n);
  }

  archived(sourceId: string): number {
    const row = this.db.prepare("SELECT COUNT(*) AS n FROM row_archive WHERE source_id = ?").get(sourceId) as { n: number };
    return Number(row.n);
  }

  /** archived_at 是替换时刻，历史采集时间取快照内的 fetchedAt，不能混用。 */
  snapshots(sourceId: string): StoredSnapshot[] {
    const source = sourceById(sourceId);
    if (!source || (source.column !== "price" && source.column !== "rank")) return [];
    const archived = this.db.prepare("SELECT id, archived_at, observed_at, row_ids, payload FROM archive_readable WHERE source_id = ? ORDER BY id").all(sourceId) as unknown as Array<ArchivedRows & { id: number; archived_at: string }>;
    const points = archived.map((entry): StoredSnapshot => {
      const rows = archiveRows<PriceView | RankView>(entry);
      return { id: `archive-${entry.id}`, sourceId, observedAt: rows[0]?.fetchedAt ?? "", archivedAt: text(entry.archived_at), current: false, rows };
    });
    const rows = source.column === "price" ? this.prices(sourceId) : this.ranks(sourceId);
    if (rows.length) points.push({ id: `current-${sourceId}`, sourceId, observedAt: rows[0].fetchedAt, archivedAt: "", current: true, rows });
    return points;
  }

  /** 按北京时间选当天最后一次完整快照，不能拿最近的旧记录填补未采样日期。 */
  priceOnDay(sourceId: string, product: string, day: string) {
    // 选出唯一的归档后再读取大字段，避免给同一天的每次观测都载入整份价目表。
    const stored = this.db.prepare(`SELECT id,observed_at FROM row_archive
      WHERE source_id=? AND observed_day=? ORDER BY julianday(observed_at) DESC,id DESC LIMIT 1`)
      .get(sourceId, day) as { id: number; observed_at: string } | undefined;
    const currentAt = this.db.prepare("SELECT fetched_at FROM prices WHERE source_id=? LIMIT 1").get(sourceId)?.fetched_at as string | undefined;
    if (currentAt && observedDay(currentAt) === day && (!stored || Date.parse(currentAt) >= Date.parse(stored.observed_at))) {
      return { day, observedAt: currentAt, rows: this.prices(sourceId, { product }) };
    }
    if (!stored) return { day, observedAt: "", rows: [] };
    const entry = this.db.prepare("SELECT observed_at,row_ids,payload FROM archive_readable WHERE id=?").get(stored.id) as unknown as ArchivedRows;
    return { day, observedAt: entry.observed_at, rows: archiveRows<PriceView>(entry).filter((row) => row.product === product) };
  }

  sampleDays(sourceId: string) {
    return this.db.prepare(`SELECT date(observed_at,'+8 hours') AS day, sum(outcome='ok') AS successes, sum(outcome!='ok') AS failures
      FROM temporal_batches WHERE source_id=? GROUP BY day ORDER BY day DESC`).all(sourceId) as unknown as Array<{ day: string; successes: number; failures: number }>;
  }

  historyChoices() { return this.historyStore.choices(); }

  snapshotPage(source: SourceDef, name: string, from: string, to: string, limit = 30, offset = 0) {
    return this.historyStore.page(source, source.column === "price" ? this.prices(source.id) : this.ranks(source.id), name, from, to, limit, offset);
  }

  eventLibrary(filter: EventFilter = {}) { return this.eventStore.list(filter); }
  eventIndex() { return this.eventStore.index(); }
  eventDetail(id: number) { return this.eventStore.detail(id); }

  modelAliases(): Array<{ profileId: string; alias: string }> {
    return this.db.prepare("SELECT profile_id AS profileId,alias FROM model_aliases ORDER BY alias").all() as Array<{ profileId: string; alias: string }>;
  }
  addModelAlias(profileId: string, alias: string): void {
    const normalized = alias.normalize("NFKC").trim().toLowerCase();
    const existing = this.db.prepare("SELECT profile_id FROM model_aliases WHERE normalized_alias=?").get(normalized) as { profile_id: string } | undefined;
    if (existing && existing.profile_id !== profileId) throw bad(409, "ALIAS_CONFLICT", "这个别名已属于另一个模型。");
    this.revision++;
    this.db.prepare("INSERT INTO model_aliases(profile_id,alias,normalized_alias) VALUES(?,?,?) ON CONFLICT(normalized_alias) DO NOTHING").run(profileId, alias, normalized);
  }
  removeModelAlias(profileId: string, alias: string): void {
    this.revision++;
    this.db.prepare("DELETE FROM model_aliases WHERE profile_id=? AND normalized_alias=?").run(profileId, alias.normalize("NFKC").trim().toLowerCase());
  }

  stageReview(source: SourceDef, after: CleanedSet, at: string, meta: { hash: string; rawPath: string }, reasons: string[]) {
    return this.reviewStore.stage(source, this.snapshot(source), after, at, meta.hash, meta.rawPath, reasons);
  }
  reviews(status: ReviewStatus | "all", limit = 30, offset = 0) { return this.reviewStore.list(status, limit, offset); }
  review(id: number) { return this.reviewStore.get(id); }

  resolveReview(id: number, action: "accept" | "ignore", at: string): void {
    const item = this.reviewStore.get(id);
    if (!item) throw bad(404, "REVIEW_NOT_FOUND", "没有这条核验记录。");
    if (item.review.status !== "pending") throw bad(409, "REVIEW_RESOLVED", "该记录已处理或已被新快照替代，请刷新。");
    const source = sourceById(item.review.sourceId)!;
    if (action === "accept" && snapshotFingerprint(this.snapshot(source)) !== item.baseFingerprint) throw bad(409, "REVIEW_STALE", "当前数据已更新，请刷新并核对最新快照。");
    this.db.exec("SAVEPOINT resolve_review");
    try {
      if (action === "accept") {
        const changed = this.replace(source, item.after, item.review.createdAt, false, at);
        this.recordRun({ sourceId: source.id, status: "ok", startedAt: item.review.createdAt, httpStatus: 200, error: "已人工确认该次采集结果", bytes: 0, hash: item.hash, rawPath: item.rawPath, extracted: item.after.rows.length, cleaned: item.after.rows.length, stored: item.after.rows.length, changed, rejected: item.after.rejected.length, reasons: {}, llmDrafts: 0, llmKept: 0, llmDropped: 0, durationMs: 0 }, item.after.rejected);
      }
      this.reviewStore.resolve(id, action === "accept" ? "accepted" : "ignored", at);
      this.db.exec("RELEASE resolve_review");
    } catch (error) { this.db.exec("ROLLBACK TO resolve_review; RELEASE resolve_review"); throw error; }
  }

  changesPage(limit = 30, offset = 0) {
    const total = Number((this.db.prepare("SELECT COUNT(*) AS n FROM diffs").get() as { n: number }).n);
    return { items: this.mapDiffs(this.db.prepare("SELECT * FROM diffs ORDER BY id DESC LIMIT ? OFFSET ?").all(limit, offset) as Raw[]), total, limit, offset };
  }
  changeDetail(id: number) {
    const row = this.db.prepare("SELECT * FROM diffs WHERE id=?").get(id) as Raw | undefined;
    return row ? { change: this.mapDiffs([row as Raw])[0], before: JSON.parse(text(row.before_json) || "null") as Record<string, unknown> | null, after: JSON.parse(text(row.after_json) || "null") as Record<string, unknown> | null } : null;
  }
  reviewChange(id: number, status: DiffView["reviewStatus"]): void {
    if (!this.db.prepare("UPDATE diffs SET review_status=? WHERE id=?").run(status, id).changes) throw bad(404, "CHANGE_NOT_FOUND", "没有这条变化记录。");
  }

  /** 这一栏成功跑过的最多次数。只有 1 次时，差分还是基线。 */
  okRuns(column: ColumnKind): number {
    const ids = SOURCES.filter((source) => source.column === column).map((source) => source.id);
    if (ids.length === 0) return 0;
    const marks = ids.map(() => "?").join(", ");
    const row = this.db.prepare(`SELECT MAX(n) AS n FROM (SELECT COUNT(*) AS n FROM runs WHERE status = 'ok' AND source_id IN (${marks}) GROUP BY source_id)`).get(...ids) as { n: number | null };
    return Number(row.n ?? 0);
  }

  private insertRows(sourceId: string, set: CleanedSet, fetchedAt: string): void {
    switch (set.column) {
      case "price": {
        const insert = this.db.prepare(`INSERT INTO prices (source_id, kind, product, tier, metric, condition, price, amount, currency, unit, quota, reset_rule, fetched_at, excerpt, brief, comparison, provenance)
          VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`);
        for (const row of set.rows) insert.run(sourceId, row.kind, row.product, row.tier, row.metric, row.condition, row.price, row.amount, row.currency, row.unit, row.quota, row.reset, fetchedAt, row.excerpt, row.brief, row.comparison ? JSON.stringify(row.comparison) : "", JSON.stringify(row.provenance ?? null));
        return;
      }
      case "rank": {
        const insert = this.db.prepare(`INSERT INTO ranks (source_id, rank_no, model, org, score, score_value, votes, board_date, basis, fetched_at, excerpt, brief, provenance)
          VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`);
        for (const row of set.rows) insert.run(sourceId, row.rank, row.model, row.org, row.score, row.scoreValue, row.votes, row.boardDate, row.basis, fetchedAt, row.excerpt, row.brief, JSON.stringify(row.provenance ?? null));
        return;
      }
      case "hot": {
        const insert = this.db.prepare("INSERT INTO hot (source_id, rank_no, title, url, heat, summary, fetched_at, excerpt, brief, provenance) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)");
        for (const row of set.rows) insert.run(sourceId, row.rank, row.title, row.url, row.heat, row.summary, fetchedAt, row.excerpt, row.brief, JSON.stringify(row.provenance ?? null));
        return;
      }
      case "event": {
        const insert = this.db.prepare("INSERT INTO events (source_id, type, title, date, detail, url, fetched_at, excerpt, brief, provenance) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)");
        for (const row of set.rows) insert.run(sourceId, row.type, row.title, row.date, row.detail, row.url, fetchedAt, row.excerpt, row.brief, JSON.stringify(row.provenance ?? null));
        return;
      }
      default: {
        const unreachable: never = set;
        return unreachable;
      }
    }
  }

  private cleanedOf(source: SourceDef): CleanedSet {
    switch (source.column) {
      case "price":
        return { column: "price", rows: this.prices(source.id), rejected: [] };
      case "rank":
        return { column: "rank", rows: this.ranks(source.id), rejected: [] };
      case "hot":
        return { column: "hot", rows: this.hot(source.id), rejected: [] };
      case "event":
        return { column: "event", rows: this.events(source.id), rejected: [] };
      default: {
        const unreachable: never = source;
        return unreachable;
      }
    }
  }

  prices(sourceId?: string, options: { summary?: boolean; id?: number; product?: string; home?: boolean } = {}): PriceView[] {
    const columns = options.summary
      ? "id,source_id,kind,product,tier,metric,condition,price,amount,currency,unit,quota,reset_rule,fetched_at"
      : "*";
    const filters = [], values: Array<string | number> = [];
    if (sourceId) { filters.push("source_id=?"); values.push(sourceId); }
    if (options.id !== undefined) { filters.push("id=?"); values.push(options.id); }
    if (options.product !== undefined) { filters.push("product=?"); values.push(options.product); }
    if (options.home) filters.push("kind='api' AND metric LIKE '输入%' AND price!='未标价'");
    const where = filters.length ? "WHERE " + filters.join(" AND ") : "";
    const rows = this.db.prepare("SELECT " + columns + " FROM prices " + where + " ORDER BY source_id,id").all(...values) as Raw[];
    return rows.map((row) => {
      const source = sourceById(text(row.source_id));
      return {
        id: Number(row.id),
        sourceId: text(row.source_id),
        vendor: source?.vendor ?? "",
        page: source?.page ?? "",
        kind: text(row.kind) === "plan" ? "plan" : "api",
        product: text(row.product),
        tier: text(row.tier),
        metric: text(row.metric),
        condition: text(row.condition),
        price: text(row.price),
        amount: row.amount === null ? null : Number(row.amount),
        currency: currencyOf(text(row.currency)),
        unit: text(row.unit),
        quota: text(row.quota),
        reset: text(row.reset_rule),
        fetchedAt: text(row.fetched_at),
        excerpt: options.summary ? "" : text(row.excerpt),
        brief: options.summary ? "" : text(row.brief),
        ...options.summary ? {} : { comparison: priceComparison(text(row.comparison)), provenance: provenanceOf(text(row.provenance)) },
      };
    });
  }

  ranks(sourceId?: string): RankView[] {
    return this.select("ranks", sourceId, "source_id, rank_no").map((row) => {
      const source = sourceById(text(row.source_id));
      return {
        id: Number(row.id),
        sourceId: text(row.source_id),
        board: source ? `${source.vendor} ${source.label}` : "",
        page: source?.page ?? "",
        rank: Number(row.rank_no),
        model: text(row.model),
        org: text(row.org),
        score: text(row.score),
        scoreValue: Number(row.score_value),
        votes: text(row.votes),
        boardDate: text(row.board_date),
        basis: text(row.basis) === "sorted" ? "sorted" : "printed",
        fetchedAt: text(row.fetched_at),
        excerpt: text(row.excerpt),
        brief: text(row.brief),
        provenance: provenanceOf(text(row.provenance)),
      };
    });
  }

  hot(sourceId?: string): HotView[] {
    return this.select("hot", sourceId, "source_id, rank_no").map((row) => ({
      id: Number(row.id),
      sourceId: text(row.source_id),
      site: sourceById(text(row.source_id))?.vendor ?? "",
      rank: Number(row.rank_no),
      title: text(row.title),
      url: text(row.url),
      heat: text(row.heat),
      summary: text(row.summary),
      fetchedAt: text(row.fetched_at),
      excerpt: text(row.excerpt),
      brief: text(row.brief),
      provenance: provenanceOf(text(row.provenance)),
    }));
  }

  events(sourceId?: string): EventView[] {
    return this.select("events", sourceId, "date DESC, id").map((row) => ({
      id: Number(row.id),
      sourceId: text(row.source_id),
      vendor: sourceById(text(row.source_id))?.vendor ?? "",
      basis: "official",
      type: eventType(text(row.type)),
      title: text(row.title),
      date: text(row.date),
      detail: text(row.detail),
      url: text(row.url),
      fetchedAt: text(row.fetched_at),
      excerpt: text(row.excerpt),
      brief: text(row.brief),
      provenance: provenanceOf(text(row.provenance)),
    }));
  }

  private select(table: string, sourceId: string | undefined, order: string): Raw[] {
    const where = sourceId ? "WHERE source_id = ?" : "";
    const statement = this.db.prepare(`SELECT * FROM ${table} ${where} ORDER BY ${order}`);
    return (sourceId ? statement.all(sourceId) : statement.all()) as Raw[];
  }

  changesOn(day: string, column?: ColumnKind): number {
    const row = column
      ? this.db.prepare("SELECT COUNT(*) AS n FROM diffs WHERE review_status <> 'ignored' AND column_kind = ? AND fetched_at >= ? AND fetched_at < ?").get(column, day, day + "~")
      : this.db.prepare("SELECT COUNT(*) AS n FROM diffs WHERE review_status <> 'ignored' AND fetched_at >= ? AND fetched_at < ?").get(day, day + "~");
    return Number((row as { n: number }).n);
  }

  diffs(limit: number): DiffView[] {
    return this.mapDiffs(this.db.prepare("SELECT * FROM diffs WHERE review_status <> 'ignored' ORDER BY id DESC LIMIT ?").all(limit) as Raw[]);
  }

  diffsOn(day: string, column?: ColumnKind, limit = 500): DiffView[] {
    const rows = column
      ? this.db.prepare("SELECT * FROM diffs WHERE review_status <> 'ignored' AND fetched_at >= ? AND fetched_at < ? AND column_kind = ? ORDER BY id DESC LIMIT ?").all(day, day + "~", column, limit)
      : this.db.prepare("SELECT * FROM diffs WHERE review_status <> 'ignored' AND fetched_at >= ? AND fetched_at < ? ORDER BY id DESC LIMIT ?").all(day, day + "~", limit);
    return this.mapDiffs(rows as Raw[]);
  }

  priceCount() {
    return Number(this.db.prepare("SELECT COUNT(*) AS n FROM prices").get()?.n);
  }

  lastChange(day: string) {
    const row = this.db.prepare("SELECT * FROM diffs WHERE review_status <> 'ignored' AND fetched_at < ? ORDER BY fetched_at DESC, id DESC LIMIT 1").get(day + "~");
    return row ? this.mapDiffs([row as Raw])[0] : null;
  }

  highlightsOn(day: string, start = day): DiffView[] {
    return this.mapDiffs(this.db.prepare("SELECT * FROM diffs WHERE review_status <> 'ignored' AND fetched_at >= ? AND fetched_at < ? ORDER BY CASE field WHEN '价格' THEN 3 WHEN '状态' THEN 2 WHEN 'row' THEN 0 ELSE 1 END DESC, id DESC LIMIT 6").all(start, day + "~") as Raw[]);
  }

  latestDiffId(): number {
    return Number((this.db.prepare("SELECT MAX(id) AS id FROM diffs").get() as { id: number | null }).id ?? 0);
  }

  lastSuccessfulHash(sourceId: string): string {
    const row = this.db.prepare("SELECT content_hash FROM runs WHERE source_id = ? AND status = 'ok' ORDER BY id DESC LIMIT 1").get(sourceId) as { content_hash: string } | undefined;
    return row?.content_hash ?? "";
  }

  diffsAfter(id: number): DiffView[] {
    return this.mapDiffs(this.db.prepare("SELECT * FROM diffs WHERE review_status <> 'ignored' AND id > ? ORDER BY id").all(id) as Raw[]);
  }

  private mapDiffs(rows: Raw[]): DiffView[] {
    return rows.map((row) => ({
      id: Number(row.id),
      sourceId: text(row.source_id),
      column: columnOf(text(row.column_kind)),
      vendor: sourceById(text(row.source_id))?.vendor ?? "",
      rowKey: text(row.row_key),
      label: text(row.label),
      field: text(row.field),
      oldValue: text(row.old_value),
      newValue: text(row.new_value),
      fetchedAt: text(row.fetched_at),
      reviewStatus: row.review_status === "confirmed" || row.review_status === "ignored" ? row.review_status : "unreviewed",
    }));
  }

  watches(): string[] {
    return (this.db.prepare("SELECT name FROM watches ORDER BY created_at").all() as Raw[]).map((row) => text(row.name));
  }

  addWatch(name: string, createdAt: string): void {
    this.db.prepare("INSERT INTO watches (name, created_at) VALUES (?, ?) ON CONFLICT(name) DO NOTHING").run(name.trim(), createdAt);
  }

  removeWatch(name: string): void {
    this.db.prepare("DELETE FROM watches WHERE name = ?").run(name);
  }

  setting(key: string, fallback: boolean): boolean {
    const row = this.db.prepare("SELECT value FROM settings WHERE key = ?").get(key) as { value: string } | undefined;
    return row ? row.value === "1" : fallback;
  }

  setSetting(key: string, value: boolean): void {
    this.db.prepare("INSERT INTO settings (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value").run(key, value ? "1" : "0");
  }

  close(): void {
    this.db.close();
  }
}

function priceComparison(value: string): PriceRow["comparison"] {
  try {
    const parsed: unknown = JSON.parse(value);
    if (!parsed || typeof parsed !== "object") return undefined;
    const fields = parsed as Record<string, unknown>;
    if (typeof fields.condition === "string" && typeof fields.quota === "string" && typeof fields.reset === "string") {
      const evidence = Array.isArray(fields.evidence) ? fields.evidence.filter((item): item is string => typeof item === "string") : undefined;
      return { condition: fields.condition, quota: fields.quota, reset: fields.reset, evidence };
    }
  } catch { /* 旧数据没有规则字段时，仍按原有字段比较。 */ }
  return undefined;
}

function mapRun(row: Raw): RunRecord {
  let reasons: Record<string, number> = {};
  try {
    reasons = JSON.parse(text(row.reasons) || "{}") as Record<string, number>;
  } catch {
    reasons = {};
  }
  return {
    durationMs: row.duration_ms === null || row.duration_ms === undefined ? null : Number(row.duration_ms),
    failureKind: text(row.failure_kind) as RunRecord["failureKind"],
    sourceId: text(row.source_id),
    startedAt: text(row.started_at),
    status: runStatus(text(row.status)),
    httpStatus: row.http_status === null ? null : Number(row.http_status),
    error: text(row.error),
    bytes: Number(row.bytes),
    hash: text(row.content_hash),
    rawPath: text(row.raw_path),
    extracted: Number(row.extracted),
    cleaned: Number(row.cleaned),
    stored: Number(row.stored),
    changed: Number(row.changed),
    rejected: Number(row.rejected),
    reasons,
    llmDrafts: Number(row.llm_drafts ?? 0),
    llmKept: Number(row.llm_kept ?? 0),
    llmDropped: Number(row.llm_dropped ?? 0),
  };
}

function runStatus(value: string): RunStatus {
  return value === "ok" || value === "没抽出" || value === "skipped" ? value : "failed";
}

function currencyOf(value: string): PriceRow["currency"] {
  return value === "USD" || value === "CNY" ? value : "";
}

function eventType(value: string): EventRow["type"] {
  return value === "release" || value === "news" || value === "status" || value === "incident" || value === "cn_access" ? value : "news";
}

function columnOf(value: string): ColumnKind {
  return value === "price" || value === "rank" || value === "hot" ? value : "event";
}

export function tableFor(column: ColumnKind): "prices" | "ranks" | "hot" | "events" {
  switch (column) {
    case "hot":
      return "hot";
    case "price":
      return "prices";
    case "rank":
      return "ranks";
    case "event":
      return "events";
    default: {
      const unreachable: never = column;
      return unreachable;
    }
  }
}

function provenanceOf(value: string): Provenance {
  try {
    const data = JSON.parse(value) as Partial<Provenance> | null;
    const origin = (v: unknown) => v === "rule" || v === "model" ? v : "unknown";
    return { extraction: origin(data?.extraction), brief: origin(data?.brief), modelFields: Array.isArray(data?.modelFields) ? data.modelFields.filter((v): v is string => typeof v === "string") : [] };
  } catch { return { extraction: "unknown", brief: "unknown", modelFields: [] }; }
}

/** 旧记录仅识别明确的暂时连接错误；权限、解析和凭据问题不自动重试。 */
export function isNetworkFailure(run: RunRecord | null): boolean {
  if (!run || run.status === "ok") return false;
  if (run.failureKind) return run.failureKind === "network";
  return run.httpStatus === 408 || run.httpStatus === 429 || (run.httpStatus !== null && run.httpStatus >= 500) || /没有连上|超过 30 秒|robots.txt 读不到/.test(run.error);
}
