export type RetrievalMethod = "keyword" | "entity" | "temporal";
export interface ContrastHit {
  title: string; source: string; id: string; version: string; observed: string; published: string;
  validFrom: string; validUntil: string; outside: boolean; matches: number[]; excerpt: string;
}
export interface ContrastResult {
  medianMs: number;
  hits: ContrastHit[];
  covered: number;
}
export interface ContrastCase {
  id: string; query: string; vendor: string; model: string; basis: string; from: string; to: string;
  targets: string[];
  methods: Record<RetrievalMethod, ContrastResult>;
}
export interface ContrastDataset {
  corpusSha256: string; supplementSha256: string; questionsSha256: string; budget: number; repeats: number;
  model: string; observedRows: number; cases: ContrastCase[];
  totals: Record<RetrievalMethod, {
    covered: number; required: number; complete: number; answerable: number;
    unsafe: number; negative: number; outside: number; hits: number; medianMs: number; p95Ms: number;
  }>;
}
