import { createHash } from "node:crypto";
import { mkdtempSync, readFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { DatabaseSync, type SQLInputValue } from "node:sqlite";
import type { TemporalEvidence } from "@followup/core";
import { LedgerStore } from "../../apps/server/src/ledger/store.js";

export const ROOT = path.dirname(fileURLToPath(import.meta.url));
export const corpusPath = path.join(ROOT, "corpus.json");
export const sha256 = (data: string | Buffer) => createHash("sha256").update(data).digest("hex");
export const readJson = <T>(file: string): T => JSON.parse(readFileSync(file, "utf8").replace(/^\uFEFF/, "")) as T;
interface Corpus { tables: Record<string, Array<Record<string, SQLInputValue>>> }
const TABLES = ["prices", "ranks", "events", "row_archive", "event_library", "event_revisions", "runs"];

/** 每次重建独立数据库，仅装载冻结的公开采集表；不打开或迁移原采集库。 */
export function loadCorpus() {
  const source = readJson<Corpus>(corpusPath);
  const dir = mkdtempSync(path.join(os.tmpdir(), "headline-pilot40-"));
  const file = path.join(dir, "headline.sqlite");
  new LedgerStore(file).close();
  const db = new DatabaseSync(file);
  db.exec("BEGIN");
  try {
    for (const table of TABLES) {
      const info = db.prepare(`PRAGMA table_info(${table})`).all() as { name: string; type: string; notnull: number; dflt_value: string | null }[];
      for (const row of source.tables[table] ?? []) {
        const cols = info.filter((c) => c.name in row || c.notnull && c.dflt_value === null);
        const values = cols.map((c) => c.name in row ? row[c.name] : c.type.includes("INT") || c.type.includes("REAL") ? 0 : "");
        db.prepare(`INSERT INTO ${table} (${cols.map((c) => '"' + c.name + '"').join(",")}) VALUES (${cols.map(() => "?").join(",")})`).run(...values);
      }
    }
    db.exec("DELETE FROM settings WHERE key IN ('history_index_v1','event_library_v1','temporal_index_v1'); COMMIT");
  } catch (error) { db.exec("ROLLBACK"); db.close(); throw error; }
  db.close();
  return { dir, file, store: new LedgerStore(file), corpusSha256: sha256(readFileSync(corpusPath)) };
}

export function allEvidence(file: string): TemporalEvidence[] {
  const db = new DatabaseSync(file, { readOnly: true });
  try {
    const rows = db.prepare("SELECT o.id,o.observed_at,o.available_at,o.origin,u.payload FROM temporal_observations o JOIN temporal_units u ON u.id=o.unit_id ORDER BY o.observed_at,o.id").all() as { id: string; observed_at: string; available_at: string; origin: TemporalEvidence["origin"]; payload: string }[];
    return rows.map((r) => ({ ...JSON.parse(r.payload), id: r.id, observedAt: r.observed_at, availableAt: r.available_at, origin: r.origin }));
  } finally { db.close(); }
}
