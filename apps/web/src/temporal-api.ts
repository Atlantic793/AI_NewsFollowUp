import type { TemporalBasis, TemporalPlan, TemporalPreview, TemporalResult, TemporalStreamEvent } from "@followup/core";
import { ApiError } from "./api";

export interface AskFields {
  query: string;
  modelId?: string;
  from: string;
  to: string;
  stateAt?: string;
  timeBasis: TemporalBasis;
}

export function fieldsOf(plan: TemporalPlan): AskFields {
  return { query: plan.query, modelId: plan.entity.id, from: plan.from, to: plan.to, stateAt: plan.stateAt, timeBasis: plan.timeBasis };
}

export async function readTemporalResponse(response: Response, onPlan: (plan: TemporalPlan) => void,
  onEvidence: (preview: TemporalPreview) => void): Promise<TemporalResult> {
  if (!response.ok) {
    const error = await response.json().catch(() => null) as { error?: { message?: string } } | null;
    throw new ApiError(error?.error?.message || "问答请求未完成。", response.status);
  }
  if (!response.headers.get("content-type")?.includes("application/x-ndjson")) return response.json();
  if (!response.body) throw new Error("没有收到问答内容。");
  const reader = response.body.pipeThrough(new TextDecoderStream()).getReader();
  let buffer = "";
  let result: TemporalResult | undefined;
  const receive = (line: string) => {
    if (!line.trim()) return;
    const event = JSON.parse(line) as TemporalStreamEvent;
    switch (event.type) {
      case "plan": onPlan(event.plan); break;
      case "evidence": onEvidence(event.preview); break;
      case "answer": result = event.answer; break;
      case "error": throw new Error(event.message);
    }
  };
  try {
    for (;;) {
      const { value, done } = await reader.read();
      if (done) break;
      const lines = (buffer + value).split("\n");
      buffer = lines.pop() ?? "";
      lines.forEach(receive);
    }
    receive(buffer);
    if (!result) throw new Error("回答传输中断。已收到的证据仍可核对。");
    return result;
  } finally {
    await reader.cancel().catch(() => {});
    reader.releaseLock();
  }
}

export async function streamAsk(fields: AskFields, signal: AbortSignal, onPlan: (plan: TemporalPlan) => void,
  onEvidence: (preview: TemporalPreview) => void) {
  const response = await fetch("/api/ledger/temporal/ask", { method: "POST", signal,
    headers: { "Content-Type": "application/json", Accept: "application/x-ndjson" },
    body: JSON.stringify({ ...fields, modelId: fields.modelId || undefined, stateAt: fields.stateAt || fields.to }) });
  return readTemporalResponse(response, onPlan, onEvidence);
}
