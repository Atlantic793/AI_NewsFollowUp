import { existsSync, mkdirSync, readFileSync, writeFileSync, readdirSync } from "node:fs";
import path from "node:path";
import { DatabaseSync } from "node:sqlite";
import { temporalEntities } from "../../apps/server/src/ledger/models.js";
import { planQuestion } from "../../apps/server/src/ledger/temporal/planner.js";
import { retrieveEvidence } from "../../apps/server/src/ledger/temporal/retrieve.js";
import { generateAnswer, TEMPORAL_PROMPT_VERSION } from "../../apps/server/src/ledger/temporal/answer.js";
import { readLlmConfig } from "../../apps/server/src/ledger/llm-config.js";
import { loadCorpus, ROOT, sha256, readJson } from "./corpus.js";
import type { Dataset, PilotQuestion, PilotResult } from "./types.js";

const args = process.argv.slice(2);
const option = (name: string) => { const i = args.indexOf(name); return i >= 0 ? args[i + 1] : undefined; };
const output = option("--out");
if (!output) throw new Error("用法：node --env-file-if-exists=.env --use-env-proxy --import tsx eval/temporal/run.ts --out eval/temporal/results/运行名 [--generate] [--ids Q01,Q02]");
const out = path.resolve(output);
const generate = args.includes("--generate");
if (existsSync(out) && readdirSync(out).length) throw new Error("结果目录非空，保留原实验；请选择新运行名。");
if (generate && !readLlmConfig().apiKey) throw new Error("未配置模型密钥；要验证生成流程请先使用项目已有模型配置。");
const data = readJson<Dataset>(path.join(ROOT, "questions.json"));
const selected = option("--ids")?.split(",");
const questions = data.questions.filter((q) => !selected || selected.includes(q.id));
if (!questions.length) throw new Error("没有匹配的题号。");
const corpus = loadCorpus();
if (corpus.corpusSha256 !== data.corpusSha256) { corpus.store.close(); throw new Error("语料哈希与题集不一致，不能混用实验。"); }
mkdirSync(out, { recursive: true });
const codeFiles = [...readdirSync(path.resolve("apps/server/src/ledger/temporal")).filter((f) => f.endsWith(".ts")).map((f) => path.join("apps/server/src/ledger/temporal", f)), "apps/server/src/ledger/models.ts", "apps/server/src/ledger/deepseek.ts", "packages/core/src/temporal.ts", "packages/core/src/sources.ts"];
writeFileSync(path.join(out, "questions.json"), readFileSync(path.join(ROOT, "questions.json")));
writeFileSync(path.join(out, "code.json"), JSON.stringify(Object.fromEntries(codeFiles.map((f) => [f.replaceAll("\\", "/"), readFileSync(f, "utf8")])), null, 2) + "\n");
const metadata = { datasetId: data.datasetId, corpusSha256: corpus.corpusSha256, questionsSha256: sha256(readFileSync(path.join(ROOT, "questions.json"))), codeSha256: sha256(codeFiles.map((f) => f + "\n" + readFileSync(f, "utf8")).join("\n")), promptVersion: TEMPORAL_PROMPT_VERSION, model: generate ? readLlmConfig().model : "not_requested", generationParameters: { temperature: 0, response_format: "json_object", timeoutMs: 30_000, maximumAttempts: 2 }, mode: generate ? "real_provider" : "retrieval_only", startedAt: new Date().toISOString(), plannedNow: "2026-12-02T12:00:00.000Z", concurrency: 2, questionIds: questions.map((q) => q.id), index: corpus.store.temporal.status() };
writeFileSync(path.join(out, "run.json"), JSON.stringify(metadata, null, 2) + "\n");
const entities = temporalEntities(corpus.store);
const results: PilotResult[] = [];

async function runOne(q: PilotQuestion): Promise<void> {
  const started = performance.now();
  const modelRequests: PilotResult["modelRequests"] = [];
  const r: PilotResult = { id: q.id, request: q.request, modelRequests, durationMs: 0, automatic: { planCorrect: false, requiredGroups: q.expected.evidenceGroups.length, coveredGroups: 0, missingGroups: [], allGroupsCovered: false, cited: 0, resolvable: 0, literalQuotes: 0, totalQuotes: 0 } };
  const fetchImpl: typeof fetch = async (input, init) => {
    const at = performance.now();
    const response = await fetch(input, init);
    // 不读取或输出请求认证头；只记录服务返回的模型名与token usage。
    const body = await response.clone().json().catch(() => ({})) as { model?: string; usage?: unknown };
    modelRequests.push({ durationMs: Math.round(performance.now() - at), status: response.status, model: body.model, usage: body.usage });
    return response;
  };
  try {
    const plan = planQuestion(q.request, entities, new Date(metadata.plannedNow)); r.plan = plan;
    if ("status" in plan) r.automatic.planCorrect = q.expected.answerability === "needs_clarification";
    else {
      r.automatic.planCorrect = (["from", "to", "stateAt", "timeBasis"] as const).every((key) => plan[key] === q.expected[key]);
      r.retrieval = retrieveEvidence(corpus.store.temporal, plan);
      if (generate) {
        r.answer = await generateAnswer({ dataDir: corpus.dir, now: () => new Date(metadata.plannedNow), fetchImpl, kaggle: null }, corpus.store.temporal, plan, r.retrieval);
        const db = new DatabaseSync(corpus.file, { readOnly: true });
        try { r.trace = JSON.parse((db.prepare("SELECT trace FROM temporal_answers WHERE id=?").get(r.answer.answerId) as { trace: string }).trace); }
        finally { db.close(); }
      }
    }
  } catch (e) { r.error = e instanceof Error ? e.message : String(e); }
  const rows = r.retrieval?.evidence ?? [];
  r.automatic.missingGroups = q.expected.evidenceGroups.filter((g) => !rows.some((e) => g.versionIds.includes(e.versionId))).map((g) => g.label);
  r.automatic.coveredGroups = r.automatic.requiredGroups - r.automatic.missingGroups.length;
  r.automatic.allGroupsCovered = !r.automatic.missingGroups.length && !r.error;
  for (const claim of r.answer?.claims ?? []) {
    for (const id of claim.evidenceIds) { r.automatic.cited++; if (corpus.store.temporal.evidence(id)) r.automatic.resolvable++; }
    for (const quote of claim.quotes) { r.automatic.totalQuotes++; if (rows.find((e) => e.id === quote.evidenceId)?.excerpt.includes(quote.quote)) r.automatic.literalQuotes++; }
  }
  r.durationMs = Math.round(performance.now() - started);
  results.push(r);
  writeFileSync(path.join(out, q.id + ".json"), JSON.stringify(r, null, 2) + "\n");
  console.log(JSON.stringify({ id: q.id, planCorrect: r.automatic.planCorrect, coverage: `${r.automatic.coveredGroups}/${r.automatic.requiredGroups}`, generation: r.answer?.generationStatus ?? (r.plan && "status" in r.plan ? r.plan.status : generate ? "not_requested" : "retrieval_only"), missing: r.automatic.missingGroups, error: r.error, durationMs: r.durationMs }));
}

let cursor = 0;
try {
  await Promise.all([0, 1].map(async () => { while (cursor < questions.length) { const q = questions[cursor++]; await runOne(q); } }));
  results.sort((a, b) => a.id.localeCompare(b.id));
  const sum = (key: keyof PilotResult["automatic"]) => results.reduce((n, r) => n + Number(r.automatic[key]), 0);
  const times = results.filter((r) => r.modelRequests.length).map((r) => r.durationMs).sort((a, b) => a - b);
  const summary = { ...metadata, finishedAt: new Date().toISOString(), questions: results.length, planCorrect: sum("planCorrect"), requiredGroups: sum("requiredGroups"), coveredGroups: sum("coveredGroups"), allGroupsCovered: sum("allGroupsCovered"), generated: results.filter((r) => r.answer?.generationStatus === "generated").length, fallback: results.filter((r) => r.answer?.generationStatus === "fallback").length, insufficient: results.filter((r) => r.answer?.status === "insufficient").length, clarified: results.filter((r) => r.plan && "status" in r.plan).length, errors: results.filter((r) => r.error).length, modelRequests: results.reduce((n, r) => n + r.modelRequests.length, 0), cited: sum("cited"), resolvable: sum("resolvable"), literalQuotes: sum("literalQuotes"), totalQuotes: sum("totalQuotes"), p95DurationMs: times[Math.max(0, Math.ceil(times.length * .95) - 1)] ?? null, semanticReview: "pending_independent_review", cost: "not_reported_by_provider; token usage retained per request" };
  writeFileSync(path.join(out, "summary.json"), JSON.stringify(summary, null, 2) + "\n");
  console.log(JSON.stringify(summary, null, 2));
} finally { corpus.store.close(); }
