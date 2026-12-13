import { createHash } from "node:crypto";
import type { DatabaseSync } from "node:sqlite";
import type { SourceDef } from "@followup/core";

export interface ArchivedRows { payload: string; observed_at: string; row_ids: string | null }

/** 保留旧库中的完整快照。新快照按实际清洗结果复用正文，行号、观测时间仍属于各次采集。 */
export function appendArchive(db: DatabaseSync, source: SourceDef, rows: readonly object[], at: string, day: string, archivedAt: string) {
  const ids: number[] = [];
  const content = rows.map((row) => {
    const { id, fetchedAt, ...fields } = row as { id: number; fetchedAt: string };
    if (fetchedAt === at) ids.push(id);
    return fields;
  });
  // 非单一时间的旧记录保留原样。不同来源、不同清洗结果或原文绝不共用正文。
  const hash = ids.length === rows.length ? createHash("sha256").update(JSON.stringify(content)).digest("hex") : null;
  const original = hash ? db.prepare("SELECT id FROM row_archive WHERE source_id=? AND content_hash=? AND reused_from IS NULL LIMIT 1")
    .get(source.id, hash) as { id: number } | undefined : null;
  return db.prepare(`INSERT INTO row_archive(source_id,column_kind,archived_at,payload,observed_at,observed_day,content_hash,reused_from,row_ids)
      VALUES (?,?,?,?,?,?,?,?,?)`).run(source.id, source.column, archivedAt, original ? "[]" : JSON.stringify(rows), at, day,
    hash, original?.id ?? null, original ? JSON.stringify(ids) : null);
}

export function archiveRows<T>(entry: ArchivedRows): T[] {
  const rows = JSON.parse(entry.payload) as T[];
  if (entry.row_ids == null) return rows;
  const ids = JSON.parse(entry.row_ids) as number[];
  if (rows.length !== ids.length) throw new Error("历史快照的原版本或行号缺失。");
  return rows.map((row, index) => ({ ...row, id: ids[index], fetchedAt: entry.observed_at }));
}
