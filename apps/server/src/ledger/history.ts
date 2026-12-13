import { dayOf, explicitValidFrom, explicitValidUntil } from "./temporal/time.js";
import { compareQuotes, type QuoteComparison, comparePrice, compareRank, diffRows, type ComparedRow, type SourceDef } from "@followup/core";
import type { LedgerStore, PriceView, RankView } from "./store.js";

export function historyCatalog(store: LedgerStore, sources: readonly SourceDef[]) {
  const ids = new Set(sources.map((source) => source.id));
  return store.historyChoices().filter((choice) => ids.has(choice.sourceId));
}

export function priceValidity(row: PriceView) {
  const reference = dayOf(row.fetchedAt);
  const condition = row.condition ?? "";
  // 一段原文可能同时列出旧价与新价。只有该行条件未注明日期时才使用原段落。
  const terms = condition && (explicitValidFrom(condition, reference) || explicitValidUntil(condition)) ? condition : row.excerpt;
  return { validFrom: explicitValidFrom(terms, reference), validUntil: explicitValidUntil(terms) };
}

export function compareHistory(store: LedgerStore, sourceId: string, name: string, from: string, to: string): QuoteComparison {
  const load = (day: string) => {
    const snapshot = store.priceOnDay(sourceId, name, day);
    return { ...snapshot, rows: snapshot.rows.map((row) => ({ ...row, ...priceValidity(row) })) };
  };
  const first = load(from), last = load(to);
  return { from, to, name, sourceId, firstAt: first.observedAt, lastAt: last.observedAt, pairs: compareQuotes(first, last) };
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
    points.push({ ...snapshot, rows: rows.map((row) => "product" in row ? { ...row, ...priceValidity(row) } : row), changes, baseline });
  }
  const samples = offset === 0 ? store.sampleDays(source.id) : [];
  const notices = offset === 0 && source.column === "price"
    ? store.eventLibrary({ vendor: source.vendor, names: [name], from, to, limit: 100 }).items
      .filter((item) => item.type !== "status").map(({ title, date, archiveId, excerpt }) => ({ title, date, archiveId, excerpt }))
    : [];
  return { samples, notices, source: { id: source.id, vendor: source.vendor, label: source.label, column: source.column, page: source.page }, name, points, total: page.total, limit, offset, hasMore: page.hasMore };
}
