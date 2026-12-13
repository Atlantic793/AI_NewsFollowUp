import { existsSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { sourceById, type ContrastDataset, type ContrastResult, type RetrievalMethod, type TemporalEvidence, type TemporalPlan } from "@followup/core";
import { quoteExample } from "@followup/core/quote-example";
import { temporalEntities } from "../../apps/server/src/ledger/models.js";
import { planQuestion } from "../../apps/server/src/ledger/temporal/planner.js";
import { retrieveEvidence } from "../../apps/server/src/ledger/temporal/retrieve.js";
import { dayOf, publicationBounds } from "../../apps/server/src/ledger/temporal/time.js";
import { allEvidence, loadCorpus, readJson, ROOT, sha256 } from "./corpus.js";
import { KeywordIndex } from "./keyword.js";

interface Target { date: string; source: string; metric?: string; amount?: number; contains: string }
interface Question {
  id: string; model: string; vendor: string; query: string; timeBasis: TemporalPlan["timeBasis"];
  from: string; to: string; targets: Target[];
}
interface Dataset {
  corpusSha256: string; supplementSha256: string; plannedAt: string; budget: number; questions: Question[];
}

const methods: RetrievalMethod[] = ["keyword", "entity", "temporal"];
const questionPath = path.join(ROOT, "contrast-questions.json");
const data = readJson<Dataset>(questionPath);
const args = process.argv.slice(2);
const out = args.includes("--out") ? args[args.indexOf("--out") + 1] : undefined;
if (args.includes("--out") && (!out || existsSync(out))) throw new Error("请用 --out 指定一个未占用的结果文件路径。");
if (args.includes("--generate")) throw new Error("此实验只比较检索，不执行生成。");
const repeats = 5;
const percentile = (times: number[], p: number) => Number([...times].sort((a, b) => a - b)[Math.ceil(times.length * p) - 1].toFixed(3));

function matches(row: TemporalEvidence, target: Target, q: Question) {
  if (row.sourceId !== target.source || row.vendor !== q.vendor) return false;
  if (!target.metric) return row.kind === "event" && row.publishedAt === target.date &&
    row.excerpt.toLowerCase().includes(target.contains.toLowerCase());
  const price = row.price;
  const date = q.timeBasis === "valid" ? row.validFrom : dayOf(row.observedAt);
  return date === target.date && row.product.toLowerCase() === q.model.toLowerCase() &&
    price?.metric === target.metric && price.amount === target.amount && price.tier === "标准" && price.condition.includes(target.contains);
}

/** 只计可明确判定超出时间范围的候选，绝不把它解释为模型已引用或已作出错误断言。 */
function outside(row: TemporalEvidence, q: Question) {
  if (q.timeBasis === "published") {
    const [first, last] = publicationBounds(row.publishedAt);
    return !first || first > q.to || last < q.from;
  }
  if (q.timeBasis === "valid") return Boolean((row.validFrom && row.validFrom > q.to) || (row.validUntil && row.validUntil < q.from));
  return dayOf(row.observedAt) > q.to;
}

const corpus = loadCorpus();
try {
  if (corpus.corpusSha256 !== data.corpusSha256) throw new Error("冻结语料指纹不一致。");
  const supplement = quoteExample();
  const extra = supplement.pairs.map((pair) => pair.after!);
  if (!extra.every((row) => row.archiveHash === data.supplementSha256)) throw new Error("价目节选指纹不一致。");
  // 仅在实验临时库内追加公开的三条跨日行。节选不能标为完整快照，不能导致其他产品被判作下架。
  corpus.store.temporal.observe(sourceById("P01")!, { column: "price", rows: extra, rejected: [] },
    supplement.lastAt, supplement.lastAt, "collected", false);
  const entities = temporalEntities(corpus.store);
  const rows = allEvidence(corpus.file).filter((e) => e.kind !== "rank");
  const unique = new Map<string, TemporalEvidence>();
  for (const row of rows) {
    const key = row.versionId + dayOf(row.observedAt);
    if (!unique.has(key)) unique.set(key, corpus.store.temporal.evidence(row.id)!);
  }
  const docs = [...unique.values()];
  const index = new KeywordIndex(docs);
  const totals = {} as ContrastDataset["totals"];
  const timings: Record<RetrievalMethod, number[]> = { keyword: [], entity: [], temporal: [] };
  const result: ContrastDataset = {
    corpusSha256: data.corpusSha256, supplementSha256: data.supplementSha256,
    questionsSha256: sha256(readFileSync(questionPath)), budget: data.budget, repeats,
    model: "not_requested", observedRows: rows.length, cases: [], totals,
  };
  const original = readJson<{ questions: Array<{ request: { query: string } }> }>(path.join(ROOT, "questions.json"));
  const prior = new Set(original.questions.map((q) => q.request.query));
  for (const q of data.questions) {
    if (prior.has(q.query)) throw new Error(q.id + " 与原开发题目重复。");
    const model = entities.find((entity) => entity.vendor === q.vendor && entity.name.toLowerCase() === q.model.toLowerCase());
    if (!model) throw new Error(q.id + " 找不到指定实体 " + q.model);
    const plan = planQuestion({ query: q.query, modelId: model.id, from: q.from, to: q.to, timeBasis: q.timeBasis },
      entities, new Date(data.plannedAt));
    if ("status" in plan) throw new Error(q.id + " 未完成实体选择。");
    for (const target of q.targets) if (!docs.some((doc) => matches(doc, target, q)))
      throw new Error(q.id + " 语料中未找到标注目标 " + JSON.stringify(target));

    // 题目目标只供校验和计分。三个方法接收同一公开问题、候选语料与证据条数上限。
    const search = (method: RetrievalMethod): TemporalEvidence[] => method === "temporal"
      ? retrieveEvidence(corpus.store.temporal, plan).evidence.slice(0, data.budget)
      : index.search(plan, method === "entity", data.budget);
    const samples: Record<RetrievalMethod, number[]> = { keyword: [], entity: [], temporal: [] };
    const found = new Map<RetrievalMethod, TemporalEvidence[]>();
    for (const method of methods) search(method);
    for (let i = 0; i < repeats; i++) for (let j = 0; j < methods.length; j++) {
      const method = methods[(i + j) % methods.length];
      const start = performance.now();
      const hits = search(method);
      const elapsed = performance.now() - start;
      samples[method].push(elapsed); timings[method].push(elapsed);
      found.set(method, hits);
    }
    const scores = {} as Record<RetrievalMethod, ContrastResult>;
    for (const method of methods) {
      const hits = found.get(method)!.map((row) => ({
        title: row.price ? [row.product, row.price.tier, row.price.metric, row.price.amount, row.price.currency, row.price.condition].filter((x) => x !== "").join(" · ") : row.title,
        source: row.sourceId, id: row.id, version: row.versionId, observed: dayOf(row.observedAt), published: row.publishedAt,
        validFrom: row.validFrom, validUntil: row.validUntil || "", outside: outside(row, q),
        matches: q.targets.flatMap((target, i) => matches(row, target, q) ? [i] : []),
        excerpt: row.excerpt.slice(0, 320),
      }));
      scores[method] = { medianMs: percentile(samples[method], .5), hits, covered: new Set(hits.flatMap((hit) => hit.matches)).size };
    }
    result.cases.push({
      id: q.id, query: q.query, vendor: q.vendor, model: q.model, basis: q.timeBasis, from: q.from, to: q.to,
      targets: q.targets.map((target) => [target.date, target.source, target.metric, target.amount, target.contains].filter((v) => v != null && v !== "").join(" · ")),
      methods: scores,
    });
  }
  for (const method of methods) {
    const cases = result.cases;
    const hits = cases.flatMap((q) => q.methods[method].hits);
    const answerable = cases.filter((q) => q.targets.length);
    const negative = cases.filter((q) => !q.targets.length);
    totals[method] = {
      covered: answerable.reduce((sum, q) => sum + q.methods[method].covered, 0),
      required: answerable.reduce((sum, q) => sum + q.targets.length, 0),
      complete: answerable.filter((q) => q.methods[method].covered === q.targets.length).length, answerable: answerable.length,
      unsafe: negative.filter((q) => q.methods[method].hits.length > 0).length, negative: negative.length,
      outside: hits.filter((hit) => hit.outside).length, hits: hits.length,
      medianMs: percentile(timings[method], .5), p95Ms: percentile(timings[method], .95),
    };
  }
  console.table(totals);
  if (out) writeFileSync(out, JSON.stringify(result, null, 2) + "\n", { flag: "wx" });
} finally {
  corpus.store.close();
  if (path.dirname(corpus.dir) === tmpdir() && /^headline-pilot40-[a-zA-Z0-9]+$/u.test(path.basename(corpus.dir)))
    rmSync(corpus.dir, { recursive: true, force: true });
}
