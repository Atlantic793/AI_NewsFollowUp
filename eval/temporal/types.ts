import type { TemporalAnswer, TemporalClarification, TemporalPlan } from "@followup/core";
import type { Retrieval } from "../../apps/server/src/ledger/temporal/retrieve.js";

export interface EvidenceGroup { label: string; versionIds: string[]; alternativeEvidenceIds: string[]; sourceId: string; url: string; publishedAt: string; observedAt: string; supportQuote: string; answerPoint: string }
export interface PilotQuestion {
  id: string;
  category: string;
  request: Record<string, unknown>;
  expected: { from: string; to: string; stateAt: string; timeBasis: string; answerability: "answerable" | "partial" | "insufficient" | "needs_clarification"; evidenceGroups: EvidenceGroup[]; answerPoints: string[]; forbiddenClaims: string[]; requiredDocuments: string[]; requiredPeriods: Array<{ basis: string; date: string }> };
  crossDocumentTime: boolean;
  reviewStatus: string;
}
export interface Dataset { datasetId: string; corpusSha256: string; questions: PilotQuestion[] }
export interface PilotResult {
  id: string;
  request: Record<string, unknown>;
  plan?: TemporalPlan | TemporalClarification;
  retrieval?: Retrieval;
  answer?: TemporalAnswer;
  error?: string;
  trace?: unknown;
  modelRequests: Array<{ durationMs: number; status: number; model?: string; usage?: unknown }>;
  durationMs: number;
  automatic: { planCorrect: boolean; requiredGroups: number; coveredGroups: number; missingGroups: string[]; allGroupsCovered: boolean; cited: number; resolvable: number; literalQuotes: number; totalQuotes: number };
}
