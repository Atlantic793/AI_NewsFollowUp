import { createHash } from "node:crypto";
import type { DatabaseSync } from "node:sqlite";
import { comparable, diffRows, sourceById, type CleanedSet, type ColumnKind, type SourceDef } from "@followup/core";

export type ReviewStatus = "pending" | "accepted" | "ignored" | "superseded";
export interface ReviewSummary {
  id: number; sourceId: string; column: ColumnKind; vendor: string; sourceLabel: string; reason: string; status: ReviewStatus;
  createdAt: string; resolvedAt: string; beforeCount: number; afterCount: number; changeCount: number;
}
interface ReviewRecord {
  id: number; source_id: string; column_kind: ColumnKind; reason: string; status: ReviewStatus; created_at: string; resolved_at: string;
  before_count: number; after_count: number; change_count: number; before_payload: string; after_payload: string; base_fingerprint: string; content_hash: string; raw_path: string;
}

/** 忽略数据库行号和观察时间，仍比较每个业务字段与原文，防止确认旧候选覆盖更新的数据。 */
export function snapshotFingerprint(set: CleanedSet): string {
  const metadata = new Set(["id", "sourceId", "vendor", "page", "board", "site", "fetchedAt", "brief", "provenance"]);
  const rows = set.rows.map((row) => Object.fromEntries(
    Object.entries(row).filter(([key]) => !metadata.has(key)).sort(([a], [b]) => a.localeCompare(b)),
  ));
  rows.sort((a, b) => JSON.stringify(a).localeCompare(JSON.stringify(b)));
  return createHash("sha256").update(JSON.stringify([set.column, rows])).digest("hex");
}

export class ReviewStore {
  constructor(private readonly db: DatabaseSync) {
    db.exec("CREATE TABLE IF NOT EXISTS snapshot_reviews (id INTEGER PRIMARY KEY AUTOINCREMENT, source_id TEXT NOT NULL, column_kind TEXT NOT NULL, reason TEXT NOT NULL, status TEXT NOT NULL DEFAULT 'pending', created_at TEXT NOT NULL, resolved_at TEXT NOT NULL DEFAULT '', before_count INTEGER NOT NULL, after_count INTEGER NOT NULL, change_count INTEGER NOT NULL, before_payload TEXT NOT NULL, after_payload TEXT NOT NULL, base_fingerprint TEXT NOT NULL, content_hash TEXT NOT NULL, raw_path TEXT NOT NULL); CREATE INDEX IF NOT EXISTS snapshot_reviews_status ON snapshot_reviews(status,id DESC); CREATE INDEX IF NOT EXISTS snapshot_reviews_source_hash ON snapshot_reviews(source_id,content_hash,base_fingerprint);");
  }

  stage(source: SourceDef, before: CleanedSet, after: CleanedSet, at: string, hash: string, rawPath: string, reasons: string[]): { id: number; status: ReviewStatus } {
    const base = snapshotFingerprint(before);
    const candidate = snapshotFingerprint(after);
    const matches = this.db.prepare("SELECT id,status,after_payload FROM snapshot_reviews WHERE source_id=? AND content_hash=? AND base_fingerprint=? AND status IN ('pending','ignored') ORDER BY id DESC").all(source.id, hash, base) as Array<{ id: number; status: ReviewStatus; after_payload: string }>;
    const existing = matches.find((row) => snapshotFingerprint(JSON.parse(row.after_payload) as CleanedSet) === candidate);
    if (existing) return { id: existing.id, status: existing.status };
    const changes = diffRows(comparable(before), comparable(after), source.column === "price" || source.column === "rank");
    this.db.exec("SAVEPOINT stage_review");
    try {
      this.supersede(source.id, at);
      const result = this.db.prepare("INSERT INTO snapshot_reviews(source_id,column_kind,reason,created_at,before_count,after_count,change_count,before_payload,after_payload,base_fingerprint,content_hash,raw_path) VALUES(?,?,?,?,?,?,?,?,?,?,?,?)")
        .run(source.id, source.column, reasons.join("；"), at, before.rows.length, after.rows.length, changes.length, JSON.stringify(before), JSON.stringify(after), base, hash, rawPath);
      this.db.exec("RELEASE stage_review");
      return { id: Number(result.lastInsertRowid), status: "pending" };
    } catch (error) { this.db.exec("ROLLBACK TO stage_review; RELEASE stage_review"); throw error; }
  }

  supersede(sourceId: string, at: string): void {
    this.db.prepare("UPDATE snapshot_reviews SET status='superseded',resolved_at=? WHERE source_id=? AND status='pending'").run(at, sourceId);
  }

  list(status: ReviewStatus | "all", limit: number, offset: number) {
    const where = status === "all" ? "" : " WHERE status=?";
    const params = status === "all" ? [] : [status];
    const total = Number((this.db.prepare("SELECT COUNT(*) AS n FROM snapshot_reviews" + where).get(...params) as { n: number }).n);
    const rows = this.db.prepare("SELECT id,source_id,column_kind,reason,status,created_at,resolved_at,before_count,after_count,change_count FROM snapshot_reviews" + where + " ORDER BY id DESC LIMIT ? OFFSET ?").all(...params, limit, offset) as unknown as ReviewRecord[];
    return { items: rows.map(summary), total, limit, offset };
  }

  get(id: number) {
    const row = this.db.prepare("SELECT * FROM snapshot_reviews WHERE id=?").get(id) as ReviewRecord | undefined;
    if (!row) return null;
    const before = JSON.parse(row.before_payload) as CleanedSet;
    const after = JSON.parse(row.after_payload) as CleanedSet;
    return { review: summary(row), before, after, changes: diffRows(comparable(before), comparable(after), row.column_kind === "price" || row.column_kind === "rank"), rawAvailable: Boolean(row.raw_path), rawPath: row.raw_path, baseFingerprint: row.base_fingerprint, hash: row.content_hash };
  }

  resolve(id: number, status: "accepted" | "ignored", at: string): void {
    this.db.prepare("UPDATE snapshot_reviews SET status=?,resolved_at=? WHERE id=?").run(status, at, id);
  }
}

function summary(row: ReviewRecord): ReviewSummary {
  const source = sourceById(row.source_id);
  return { id: Number(row.id), sourceId: row.source_id, column: row.column_kind, vendor: source?.vendor ?? "", sourceLabel: source?.label ?? row.source_id, reason: row.reason, status: row.status, createdAt: row.created_at, resolvedAt: row.resolved_at, beforeCount: Number(row.before_count), afterCount: Number(row.after_count), changeCount: Number(row.change_count) };
}
