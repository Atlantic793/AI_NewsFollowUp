/** 时序问答的接口契约；时间按 Asia/Shanghai 的日历日期解释。 */
export type TemporalTopic = "price" | "limits" | "updates";
export type TemporalBasis = "observed" | "published" | "valid";
export interface TemporalEntity { id: string; name: string; vendor: string; aliases: string[] }
export interface TemporalPlan {
  query: string;
  entity: TemporalEntity;
  from: string;
  to: string;
  stateAt: string;
  timeBasis: TemporalBasis;
  intent: "state" | "changes" | "events";
  topics: Array<{ id: TemporalTopic; label: string; terms: string[] }>;
  metric: "input" | "output" | "cache" | "all";
  plannedAt: string;
  timezone: "Asia/Shanghai";
}
export interface TemporalPrice {
  amount: number | null;
  currency: string;
  unit: string;
  metric: string;
  tier: string;
  condition: string;
  quota: string;
  reset?: string;
}
export interface TemporalEvidence {
  id: string;
  documentId: string;
  versionId: string;
  sourceId: string;
  vendor: string;
  kind: "price" | "rank" | "event";
  title: string;
  url: string;
  sourceUrl?: string;
  product: string;
  factKey: string;
  excerpt: string;
  observedAt: string;
  publishedAt: string;
  validFrom: string;
  validUntil?: string;
  availableAt: string;
  origin: "collected" | "backfill";
  price: TemporalPrice | null;
}
export interface SelectedEvidence extends TemporalEvidence {
  roles: Array<"baseline" | "end" | "change" | "context" | "scheduled">;
  topics: TemporalTopic[];
}
export interface TemporalCalculation {
  id: string;
  label: string;
  before: number;
  after: number;
  delta: number;
  percent: number | null;
  currency: string;
  unit: string;
  evidenceIds: [string, string];
}
export interface TemporalCoverage {
  required: number;
  covered: number;
  groups: Array<{ id: string; label: string; evidenceIds: string[] }>;
  missing: string[];
  documentCount: number;
  observationDays: string[];
  truncated: boolean;
}
export interface TemporalClaim {
  topic: TemporalTopic;
  text: string;
  evidenceIds: string[];
  quotes: Array<{ evidenceId: string; quote: string }>;
  calculationIds: string[];
}
export interface TemporalAnswer {
  answerId: string;
  status: "answered" | "partial" | "insufficient";
  generationStatus: "generated" | "fallback" | "not_requested";
  plan: TemporalPlan;
  claims: TemporalClaim[];
  evidence: SelectedEvidence[];
  calculations: TemporalCalculation[];
  coverage: TemporalCoverage;
  warnings: string[];
  model: string;
  corpusVersion: string;
  createdAt: string;
  durationMs: number;
  process?: TemporalProcess;
}
/** 面向用户的检索计数和校验摘要。原始模型响应与内部提示只保留在服务端。 */
export interface TemporalProcess {
  strategy: "fts5" | "text";
  candidates: number;
  entities: number;
  matched: number;
  inPeriod: number;
  selected: number;
  duplicateCount: number;
  limited: boolean;
  excluded: Array<{ label: string; reason: string }>;
  retrievalMs: number;
  attempts?: Array<{ outcome: "accepted" | "rejected" | "unavailable"; reasons: string[] }>;
}
export type TemporalPreview = Pick<TemporalAnswer, "plan" | "evidence" | "calculations" | "coverage" | "warnings" | "corpusVersion" | "process">;
export type TemporalStreamEvent =
  | { type: "plan"; plan: TemporalPlan }
  | { type: "evidence"; preview: TemporalPreview }
  | { type: "answer"; answer: TemporalAnswer }
  | { type: "error"; message: string };
export interface AnswerSummary {
  id: string;
  query: string;
  entity: string;
  vendor: string;
  createdAt: string;
  status: TemporalAnswer["status"];
  generationStatus: TemporalAnswer["generationStatus"];
  favorite: boolean;
}
export interface TemporalClarification { status: "needs_clarification"; message: string; candidates: TemporalEntity[] }
export type TemporalResult = TemporalAnswer | TemporalClarification;
export interface TemporalIndexStatus { units: number; observations: number; documents: number; searchMode: "fts5" | "text"; generation: number }
