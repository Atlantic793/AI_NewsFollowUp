import type { CleanedSet, CostPrice, HistoricalPrice, FieldDiff } from "@followup/core";
import type { DiffView, EventView, EventType, PriceView, RankView, SourceView } from "./types";

export interface CostCatalog { prices: CostPrice[]; usdToCny: number; sources: SourceView[] }
export interface HistoryChoice { sourceId: string; column: "price" | "rank"; vendor: string; sourceLabel: string; name: string; kind: string }
export interface HistoryPoint {
  id: string;
  sourceId: string;
  observedAt: string;
  archivedAt: string;
  current: boolean;
  baseline: boolean;
  rows: Array<HistoricalPrice | RankView>;
  changes: Array<{ key: string; label: string; field: string; oldValue: string; newValue: string }>;
}
export interface HistoryBody {
  samples: Array<{ day: string; successes: number; failures: number }>;
  notices: Array<{ title: string; date: string; archiveId: number; excerpt: string }>;
  source: { id: string; vendor: string; label: string; column: string; page: string }; name: string; points: HistoryPoint[]; total: number; limit: number; offset: number; hasMore: boolean }
export interface EventCard { id: string; vendor: string; title: string; date: string; lastDate: string; types: EventType[]; sources: EventView[]; reason: string }

export interface ModelSummary {
  id: string;
  name: string;
  vendor: string;
  aliases: string[];
  priceCount: number;
  rankCount: number;
  eventCount: number;
  lastSeenAt: string;
}

export interface ArchiveEvent extends EventView {
  archiveId: number;
  firstSeenAt: string;
  lastSeenAt: string;
  active: boolean;
}

export interface ModelHistoryReference {
  sourceId: string;
  name: string;
  column: "price" | "rank";
  sourceLabel: string;
}

export interface ModelDetail {
  model: ModelSummary;
  prices: PriceView[];
  ranks: RankView[];
  events: ArchiveEvent[];
  history: ModelHistoryReference[];
  aliases: string[];
}

export type ReviewStatus = "pending" | "accepted" | "ignored" | "superseded";
export interface ReviewSummary {
  id: number;
  sourceId: string;
  column: "price" | "rank" | "hot" | "event";
  vendor: string;
  sourceLabel: string;
  reason: string;
  status: ReviewStatus;
  createdAt: string;
  resolvedAt: string | null;
  beforeCount: number;
  afterCount: number;
  changeCount: number;
}

export interface ReviewDetail {
  review: ReviewSummary;
  before: CleanedSet;
  after: CleanedSet;
  changes: FieldDiff[];
  rawAvailable: boolean;
}

export type ChangeReviewStatus = "unreviewed" | "confirmed" | "ignored";
export interface ReviewedDiff extends DiffView { reviewStatus: ChangeReviewStatus }
export interface ChangeDetail {
  change: ReviewedDiff;
  before: Record<string, unknown> | null;
  after: Record<string, unknown> | null;
}
