import { comparePrice, compareRank, diffRows, type ComparedRow, type SourceDef } from "@followup/core";
import type { LedgerStore, PriceView, RankView } from "./store.js";

export function historyCatalog(store: LedgerStore, sources: readonly SourceDef[]) {
  const ids = new Set(sources.map((source) => source.id));
  return store.historyChoices().filter((choice) => ids.has(choice.sourceId));
}

export function historyTimeline(store: LedgerStore, source: SourceDef, name: string, from = "", to = "", limit = 30, offset = 0) {
  const page = store.snapshotPage(source, name, from, to, limit, offset);
  const rowsOf = (rows: Array<PriceView | RankView>) => rows.filter((row) => ("product" in row ? row.product : row.model) === name);
  const compare = (rows: Array<PriceView | RankView>) => rows.map((row) => "product" in row ? comparePrice(row) : compareRank(row));
  let previous: ComparedRow[] | null = page.previous ? compare(rowsOf(page.previous.rows)) : null;
  const points = [];
  for (const snapshot of page.points) {
    const rows = rowsOf(snapshot.rows);
    const comparable = compare(rows);
    const changes = previous ? diffRows(previous, comparable) : [];
    const baseline = previous === null;
    previous = comparable;
    points.push({ ...snapshot, rows, changes, baseline });
  }
  return { source: { id: source.id, vendor: source.vendor, label: source.label, column: source.column, page: source.page }, name, points, total: page.total, limit, offset, hasMore: page.hasMore };
}
