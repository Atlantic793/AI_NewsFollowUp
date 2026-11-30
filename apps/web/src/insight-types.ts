import type { CostPrice } from "@followup/core/cost";
import type { EventView, EventType, RankView, SourceView } from "./types";

export interface CostCatalog { prices: CostPrice[]; usdToCny: number; sources: SourceView[] }
export interface HistoryChoice { sourceId: string; column: "price" | "rank"; vendor: string; sourceLabel: string; name: string; kind: string }
export interface HistoryPoint {
  id: string;
  sourceId: string;
  observedAt: string;
  archivedAt: string;
  current: boolean;
  baseline: boolean;
  rows: Array<CostPrice | RankView>;
  changes: Array<{ key: string; label: string; field: string; oldValue: string; newValue: string }>;
}
export interface HistoryBody { source: { id: string; vendor: string; label: string; column: string; page: string }; name: string; points: HistoryPoint[] }
export interface EventCard { id: string; vendor: string; title: string; date: string; lastDate: string; types: EventType[]; sources: EventView[]; reason: string }
