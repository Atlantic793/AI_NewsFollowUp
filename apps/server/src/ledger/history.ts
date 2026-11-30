import { comparePrice, compareRank, diffRows, shanghaiDate, type ComparedRow, type SourceDef } from "@followup/core";
import type { LedgerStore, PriceView, RankView } from "./store.js";

export function historyCatalog(store: LedgerStore, sources: readonly SourceDef[]) {
  const choices = new Map<string, { sourceId: string; column: "price" | "rank"; vendor: string; sourceLabel: string; name: string; kind: string }>();
  for (const source of sources) {
    if (source.column !== "price" && source.column !== "rank") continue;
    for (const snapshot of store.snapshots(source.id)) {
      for (const row of snapshot.rows) {
        const name = "product" in row ? row.product : row.model;
        choices.set(JSON.stringify([source.id, name]), { sourceId: source.id, column: source.column, vendor: source.vendor, sourceLabel: source.label, name, kind: "kind" in row ? row.kind : "model" });
      }
    }
  }
  return [...choices.values()].sort((a, b) => a.vendor.localeCompare(b.vendor, "zh-CN") || a.name.localeCompare(b.name) || a.sourceId.localeCompare(b.sourceId));
}

export function historyTimeline(store: LedgerStore, source: SourceDef, name: string, from = "", to = "") {
  let previous: ComparedRow[] | null = null;
  let started = false;
  const points = [];
  for (const snapshot of store.snapshots(source.id)) {
    const rows = snapshot.rows.filter((row) => ("product" in row ? row.product : row.model) === name);
    if (!rows.length && !started) continue;
    started = true;
    const comparable = rows.map((row) => "product" in row ? comparePrice(row as PriceView) : compareRank(row as RankView));
    const changes = previous ? diffRows(previous, comparable) : [];
    const baseline = previous === null;
    previous = comparable;
    const day = snapshot.observedAt && Number.isFinite(Date.parse(snapshot.observedAt)) ? shanghaiDate(new Date(snapshot.observedAt)) : "";
    if ((from && (!day || day < from)) || (to && (!day || day > to))) continue;
    points.push({ ...snapshot, rows, changes, baseline });
  }
  return { source: { id: source.id, vendor: source.vendor, label: source.label, column: source.column, page: source.page }, name, points };
}
