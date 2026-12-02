/** 对真实服务已返回的原始JSON重放修复后的确定性校验，不重采样模型、不改写模型文字。 */
import { existsSync, mkdirSync, readFileSync, readdirSync, writeFileSync } from "node:fs";
import path from "node:path";
import { validateClaims, TEMPORAL_PROMPT_VERSION } from "../../apps/server/src/ledger/temporal/answer.js";
import { ROOT, readJson, sha256 } from "./corpus.js";
import type { PilotResult } from "./types.js";

const source = path.join(ROOT, "results/acceptance-generation");
const out = path.join(ROOT, "results/delivery-results");
const overrides = new Set(["Q14.json", "Q27.json", "Q29.json"]);
const targeted = path.join(ROOT, "results/targeted-repair");
if (existsSync(out)) throw new Error("保留已有重放结果；不覆盖。");
mkdirSync(out, { recursive: true });
const summary = readJson<Record<string, unknown>>(path.join(source, "summary.json"));
const sourceCode = readJson<Record<string, string>>(path.join(source, "code.json"));
const currentCode = Object.fromEntries(Object.keys(sourceCode).map((file) => [file, readFileSync(path.resolve(file), "utf8")]));
writeFileSync(path.join(out, "code.json"), JSON.stringify(currentCode, null, 2) + "\n");
writeFileSync(path.join(out, "questions.json"), readFileSync(path.join(ROOT, "questions.json")));
const rows: PilotResult[] = [];
const audits: unknown[] = [];
for (const name of readdirSync(source).filter((name) => /^Q\d{2}\.json$/u.test(name)).sort()) {
  const origin = overrides.has(name) ? targeted : source;
  const r = readJson<PilotResult>(path.join(origin, name));
  const trace = r.trace as { input: Parameters<typeof validateClaims>[1]; attempts: Array<{ value: unknown; validationErrors: string[] }> } | undefined;
  if (r.answer && trace?.attempts.length) {
    const last = trace.attempts.at(-1)!;
    const checked = validateClaims(last.value, trace.input);
    audits.push({ id: r.id, sourceRun: path.basename(origin), originalGenerationStatus: r.answer.generationStatus, originalErrors: last.validationErrors, replayErrors: checked.errors, modelTextChanged: false });
    if (checked.errors.length) throw new Error(`${r.id} 重放仍失败：${checked.errors.join("；")}`);
    r.answer.claims = checked.claims;
    r.answer.generationStatus = "generated";
    r.answer.status = r.answer.coverage.missing.length || r.answer.coverage.truncated ? "partial" : "answered";
    r.answer.warnings = r.answer.warnings.filter((w) => !w.startsWith("模型结果未完成或未通过"));
    r.automatic.cited = checked.claims.reduce((n, c) => n + c.evidenceIds.length, 0);
    r.automatic.resolvable = r.automatic.cited;
    r.automatic.totalQuotes = checked.claims.reduce((n, c) => n + c.quotes.length, 0);
    r.automatic.literalQuotes = r.automatic.totalQuotes;
  }
  rows.push(r);
  writeFileSync(path.join(out, name), JSON.stringify({ ...r, validationReplay: { sourceRun: path.basename(origin), newModelRequests: 0, modelTextChanged: false } }, null, 2) + "\n");
}
const sum = (key: "cited" | "resolvable" | "literalQuotes" | "totalQuotes") => rows.reduce((n, r) => n + r.automatic[key], 0);
const targetedSummary = readJson<Record<string, unknown>>(path.join(targeted, "summary.json"));
const metadata = { ...summary, mode: "revalidated_real_provider_outputs_with_targeted_repairs", sourceRun: "acceptance-generation", targetedRun: "targeted-repair", targetedQuestionIds: ["Q14", "Q27", "Q29"], targetedModelRequests: targetedSummary.modelRequests, modelRequestsTotalIncludingTargeted: Number(summary.modelRequests) + Number(targetedSummary.modelRequests), validationVersion: TEMPORAL_PROMPT_VERSION, sourcePromptVersions: { "acceptance-generation": summary.promptVersion, "targeted-repair": targetedSummary.promptVersion }, sourceCodeSha256: summary.codeSha256, codeSha256: sha256(JSON.stringify(currentCode)), codeHashConvention: "sha256(JSON.stringify(code.json parsed object))", promptVersion: TEMPORAL_PROMPT_VERSION, replayedAt: new Date().toISOString(), newModelRequests: 0, latencyAndUsageOrigin: "full acceptance-generation run; targeted-repair measurements remain separate; this replay made no model requests", generated: rows.filter((r) => r.answer?.generationStatus === "generated").length, fallback: rows.filter((r) => r.answer?.generationStatus === "fallback").length, cited: sum("cited"), resolvable: sum("resolvable"), totalQuotes: sum("totalQuotes"), literalQuotes: sum("literalQuotes"), semanticReview: "pending_independent_review" };
writeFileSync(path.join(out, "summary.json"), JSON.stringify(metadata, null, 2) + "\n");
writeFileSync(path.join(out, "run.json"), JSON.stringify(metadata, null, 2) + "\n");
writeFileSync(path.join(out, "validation-replay.json"), JSON.stringify(audits, null, 2) + "\n");
console.log(JSON.stringify({ questions: rows.length, generated: metadata.generated, newModelRequests: 0, recovered: audits.filter((a) => (a as { originalGenerationStatus: string }).originalGenerationStatus === "fallback") }, null, 2));
