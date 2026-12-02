import { mkdtempSync, rmSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { DatabaseSync } from "node:sqlite";
import { Hono } from "hono";
import { afterEach, describe, expect, it, vi } from "vitest";
import { sourceById, type TemporalAnswer, type TemporalPlan } from "@followup/core";
import { mountLedger } from "../src/ledger/http.js";
import { LedgerStore } from "../src/ledger/store.js";
import { temporalEntities } from "../src/ledger/models.js";
import { planQuestion } from "../src/ledger/temporal/planner.js";
import { retrieveEvidence } from "../src/ledger/temporal/retrieve.js";
import { validateClaims } from "../src/ledger/temporal/answer.js";
import { explicitValidFrom } from "../src/ledger/temporal/time.js";
import { HttpError } from "../src/http-error.js";
import { demoEvents, demoPrice, seedTemporalDemo } from "./fixtures/temporal.js";

const resources: Array<{ store: LedgerStore; dir: string }> = [];
const query = "model-a 在11月8—22日的输入价格和调用限制有哪些变化，哪些已经生效？";
const now = new Date("2026-12-02T08:00:00Z");
function setup(fetchImpl: typeof fetch = vi.fn(async () => { throw new Error("不得联网"); }) as typeof fetch) {
  const dir = mkdtempSync(path.join(os.tmpdir(), "hc-temporal-"));
  const app = new Hono();
  app.onError((e, c) => c.json({ error: { message: e.message } }, e instanceof HttpError ? e.status : 500));
  const store = mountLedger(app, { dataDir: dir, now: () => now, fetchImpl, kaggle: null });
  resources.push({ store, dir }); seedTemporalDemo(store);
  return { app, store, dir };
}
afterEach(() => { vi.unstubAllEnvs(); for (const { store, dir } of resources.splice(0)) { store.close(); rmSync(dir, { recursive: true, force: true }); } });
const post = (app: Hono, url: string, body: unknown, headers: Record<string, string> = {}) => app.request(url, { method: "POST", headers: { "content-type": "application/json", ...headers }, body: JSON.stringify(body) });
function plan(store: LedgerStore, overrides: Record<string, unknown> = {}): TemporalPlan {
  const result = planQuestion({ query, ...overrides }, temporalEntities(store), now);
  if ("status" in result) throw new Error(result.message);
  return result;
}

describe("历史证据索引", () => {
  it("保留跨文档和历史版本，正文可检索，重复内容再次出现仍有新观测", () => {
    const { store } = setup();
    expect(store.temporal.status().searchMode).toBe("fts5");
    const before = store.temporal.candidates(["model-a"], "OpenAI").items;
    expect(new Set(before.map((e) => e.documentId)).size).toBe(3);
    expect(before.filter((e) => e.kind === "price")).toHaveLength(3);
    expect(before.filter((e) => e.kind === "price" && e.price?.amount === 1.5).map((e) => e.versionId)[0]).toBe(before.filter((e) => e.kind === "price" && e.price?.amount === 1.5).map((e) => e.versionId)[1]);
    store.replace(sourceById("P01")!, demoPrice(2), "2026-11-24T10:00:00+08:00");
    const returned = store.temporal.candidates(["model-a"], "OpenAI").items.filter((e) => e.price?.amount === 2);
    expect(returned).toHaveLength(2); expect(returned[0].versionId).toBe(returned[1].versionId); expect(returned[0].id).not.toBe(returned[1].id);
    expect(store.temporal.keywordMatches(["请求上限"]).size).toBeGreaterThan(0);
  });
  it("待核验及拒绝候选不进入索引，接受时间单独保存", () => {
    const { store } = setup();
    const candidate = store.stageReview(sourceById("P01")!, demoPrice(9), "2026-11-25T10:00:00+08:00", { hash: "candidate", rawPath: "" }, ["异常"]);
    expect(store.temporal.candidates(["model-a"], "OpenAI").items.some((e) => e.price?.amount === 9)).toBe(false);
    store.resolveReview(candidate.id, "accept", "2026-11-26T12:00:00+08:00");
    const evidence = store.temporal.candidates(["model-a"], "OpenAI").items.find((e) => e.price?.amount === 9)!;
    expect(evidence.observedAt).toBe("2026-11-25T02:00:00.000Z"); expect(evidence.availableAt).toBe("2026-11-26T04:00:00.000Z");
    const ignored = store.stageReview(sourceById("P01")!, demoPrice(99), "2026-11-27T10:00:00+08:00", { hash: "ignored", rawPath: "" }, ["异常"]);
    store.resolveReview(ignored.id, "ignore", "2026-11-28T10:00:00+08:00");
    expect(store.temporal.candidates(["model-a"], "OpenAI").items.some((e) => e.price?.amount === 99)).toBe(false);
  });
  it("旧库回补和两次重启幂等，原历史与稳定证据保留", () => {
    const { store, dir } = setup(); const snapshots = store.archived("P01"); store.close(); resources.pop();
    const old = new DatabaseSync(path.join(dir, "headline.sqlite"));
    old.exec("DROP TABLE temporal_fts; DROP TABLE temporal_units; DROP TABLE temporal_observations; DROP TABLE temporal_batches; DROP TABLE temporal_answers; DELETE FROM settings WHERE key LIKE 'temporal_%'; PRAGMA user_version=6"); old.close();
    let reopened = new LedgerStore(path.join(dir, "headline.sqlite"));
    const first = reopened.temporal.status(); const sample = reopened.temporal.candidates(["model-a"], "OpenAI").items[0];
    expect(reopened.archived("P01")).toBe(snapshots); expect(first.documents).toBe(3); expect(sample.origin).toBe("backfill"); expect(sample.availableAt).toBe("");
    reopened.close(); reopened = new LedgerStore(path.join(dir, "headline.sqlite")); resources.push({ store: reopened, dir });
    expect(reopened.temporal.status()).toEqual(first); expect(reopened.temporal.evidence(sample.id)).toEqual(sample);
  });
});

describe("时间计划与多文档检索", () => {
  it("解析中文区间并拆分价格与调用限制，保留开始前基线", () => {
    const { store } = setup(); const p = plan(store);
    expect(p).toMatchObject({ from: "2026-11-08", to: "2026-11-22", metric: "input", topics: [{ id: "price" }, { id: "limits" }] });
    const r = retrieveEvidence(store.temporal, plan(store, { from: "2026-11-09" }));
    expect(r.coverage.documentCount).toBe(3); expect(r.calculations).toMatchObject([{ before: 2, after: 1.5, delta: -0.5, percent: -25 }]);
    expect(r.evidence.some((e) => e.roles.includes("baseline") && e.observedAt.startsWith("2026-11-08"))).toBe(true);
    expect(r.evidence.some((e) => e.validFrom === "2026-11-20")).toBe(true);
  });
  it("生效前保留旧限制，将未来条款标为计划，不把未来快照当成历史观测", () => {
    const { store } = setup();
    const r = retrieveEvidence(store.temporal, plan(store, { to: "2026-11-19", stateAt: "2026-11-19", timeBasis: "valid" }));
    const limit = r.evidence.filter((e) => e.title.includes("调用限制"));
    expect(limit.some((e) => e.roles.includes("scheduled") && e.validFrom === "2026-11-20")).toBe(true);
    expect(limit.some((e) => e.roles.includes("end") && e.excerpt.includes("上限100次"))).toBe(true);
    const observed = retrieveEvidence(store.temporal, plan(store, { from: "2026-11-13", to: "2026-11-13" }));
    expect(observed.evidence.filter((e) => e.kind === "price").every((e) => e.price?.amount === 2)).toBe(true);
    expect(observed.evidence.every((e) => e.observedAt < "2026-11-14T00:00:00.000Z")).toBe(true);
  });
  it("截至日期包含北京时间当天，未来一天的快照不泄漏", () => {
    const { store } = setup();
    store.replace(sourceById("P01")!, demoPrice(1.2), "2026-11-23T15:59:59Z");
    store.replace(sourceById("P01")!, demoPrice(1), "2026-11-23T16:00:00Z");
    const r = retrieveEvidence(store.temporal, plan(store, { to: "2026-11-23" }));
    expect(r.evidence.some((e) => e.price?.amount === 1.2)).toBe(true);
    expect(r.evidence.some((e) => e.price?.amount === 1)).toBe(false);
  });
  it("开始日内的两次采样保留首个基线，不吞掉当天变化", () => {
    const { store } = setup();
    store.replace(sourceById("P01")!, demoPrice(1.8), "2026-11-08T18:00:00+08:00");
    const r = retrieveEvidence(store.temporal, plan(store));
    expect(r.calculations[0]).toMatchObject({ before: 2, after: 1.5, percent: -25 });
    expect(r.evidence.some((e) => e.price?.amount === 1.8 && e.roles.includes("change"))).toBe(true);
  });
  it("生效模式按条款生效顺序选择状态，不让晚发现的旧条款覆盖新条款", () => {
    const { store } = setup();
    const older = demoEvents(true, false);
    if (older.column === "event") older.rows[0] = { ...older.rows[0], date: "2026-11-09", excerpt: "model-a 标准档调用限制：自2026年11月10日起，每分钟请求上限50次。" };
    store.replace(sourceById("N02")!, older, "2026-11-25T10:00:00+08:00");
    const r = retrieveEvidence(store.temporal, plan(store, { timeBasis: "valid" }));
    const end = r.evidence.filter((e) => e.title.includes("调用限制") && e.roles.includes("end"));
    expect(end).toHaveLength(1); expect(end[0].validFrom).toBe("2026-11-20");
  });
  it("实体版本和厂商严格隔离，不混入 model-a-2 或其他厂商", () => {
    const { store } = setup();
    store.replace(sourceById("P06")!, demoPrice(999, "model-a"), "2026-11-22T12:00:00+08:00");
    const p = temporalEntities(store).find((m) => m.name === "model-a" && m.vendor === "OpenAI")!;
    const other = demoEvents(false); if (other.column === "event") other.rows = other.rows.map((e) => ({ ...e, title: "model-a-2 发布", excerpt: "model-a-2 全新价格999元及请求上限9000次。" }));
    store.replace(sourceById("N02")!, other, "2026-11-22T12:00:00+08:00");
    const r = retrieveEvidence(store.temporal, plan(store, { modelId: p.id }));
    expect(r.evidence.every((e) => e.vendor === "OpenAI" && !e.excerpt.includes("model-a-2"))).toBe(true);
    expect(planQuestion({ query }, temporalEntities(store), now)).toMatchObject({ status: "needs_clarification" });
  });
  it("不同条件不计算差额；来源条目消失不能当作终点价格", () => {
    const { store } = setup();
    store.replace(sourceById("P01")!, demoPrice(1, "model-a", "海外；缓存；批处理"), "2026-11-22T12:00:00+08:00");
    const r = retrieveEvidence(store.temporal, plan(store));
    expect(r.calculations).toHaveLength(0);
    expect(r.warnings.some((s) => s.includes("没有对应条目"))).toBe(true);
  });
  it("大量计价条件不会把独立的调价公告挤出上下文", () => {
    const { store } = setup();
    for (const [day, amount] of [["08", 2], ["22", 1.5]] as const) {
      const set = demoPrice(amount);
      if (set.column === "price") set.rows = Array.from({ length: 24 }, (_, i) => ({ ...set.rows[0], condition: `独立测试条件${i}` }));
      store.replace(sourceById("P01")!, set, `2026-11-${day}T12:00:00+08:00`);
    }
    const r = retrieveEvidence(store.temporal, plan(store));
    expect(r.evidence.length).toBeLessThanOrEqual(16);
    expect(r.coverage.truncated).toBe(true);
    expect(r.evidence.some((e) => e.title.includes("输入价调整公告"))).toBe(true);
    expect(r.evidence.some((e) => e.title.includes("调用限制"))).toBe(true);
  });
  it.each([{ from: "2026-02-30" }, { from: "2026-11-23", to: "2026-11-22" }, { stateAt: "2026-12-01" }, { timeBasis: "unknown" }, { knowledgeMode: "asof" }])("拒绝无效或未实现的时间模式 %j", (body) => { const { store } = setup(); expect(() => plan(store, body)).toThrow(); });
  it("查询早于首份证据时返回不足，不填造过去", () => { const { store } = setup(); const r = retrieveEvidence(store.temporal, plan(store, { from: "2026-10-01", to: "2026-10-02" })); expect(r.evidence).toHaveLength(0); expect(r.coverage.covered).toBe(0); });
  it("只识别明示且唯一的有效期，多个时间不合并为一条有效期", () => {
    expect(explicitValidFrom("通知2026年11月10日发布，自2026年11月15日起调整", "2026-11-12")).toBe("2026-11-15");
    expect(explicitValidFrom("2026年11月10日发布", "2026-11-12")).toBe("");
    expect(explicitValidFrom("自11月15日起降价，自11月20日起增额", "2026-11-12")).toBe("");
    expect(explicitValidFrom("Effective **December 3, 2026**, requests will route automatically.", "2026-11-05")).toBe("2026-12-03");
  });
  it("按发布日期检索晚采集公告，保留月精度，并排除仅链接路径提及的模型", () => {
    const { store } = setup();
    const set = demoEvents(false, false);
    if (set.column !== "event") throw new Error("fixture");
    set.rows = [
      { ...set.rows[0], title: "model-a 月度更新", date: "2026-07", excerpt: "2026年7月 model-a 开放新的批量处理功能，未注明日号。" },
      { ...set.rows[0], title: "other-model 图像生成", date: "2026-07-14", excerpt: "other-model 新增图像生成，请见[说明](https://example.test/models/model-a)。" },
    ];
    store.replace(sourceById("N02")!, set, "2026-11-21T10:00:00+08:00");
    const p = plan(store, { query: "按发布日期，model-a在2026年7月到8月发布了什么？" });
    expect(p).toMatchObject({ from: "2026-07-01", to: "2026-08-31", timeBasis: "published" });
    const r = retrieveEvidence(store.temporal, p);
    expect(r.evidence).toHaveLength(1); expect(r.evidence[0].publishedAt).toBe("2026-07");
    expect(retrieveEvidence(store.temporal, { ...p, timeBasis: "observed" }).evidence).toHaveLength(0);
  });
  it("同一表格不串模型，按档位、上下文和多个计价项选择结构化价格", () => {
    const { store } = setup(); const set = demoPrice(2, "model-a", "短上下文 ≤272K");
    if (set.column !== "price") throw new Error("fixture");
    const base = { ...set.rows[0], excerpt: "MODEL | model-a | other-model\nINPUT | 2 | 9\nOUTPUT | 8 | 99\nCACHE | 0.2 | 0.9" };
    set.rows = [base, { ...base, metric: "输出", amount: 8 }, { ...base, metric: "缓存读取", amount: 0.2 }, { ...base, product: "other-model", amount: 9 }, { ...base, tier: "Flex", amount: 1 }, { ...base, condition: "长上下文 >272K", amount: 4 }];
    store.replace(sourceById("P01")!, set, "2026-11-23T10:00:00+08:00");
    const p = plan(store, { query: "11月23日model-a标准档短上下文的输入、输出及缓存命中价分别是多少？" });
    const rows = retrieveEvidence(store.temporal, p).evidence.filter((e) => e.kind === "price");
    expect(rows.map((e) => e.price?.amount).sort((a, b) => a! - b!)).toEqual([0.2, 2, 8]);
    expect(rows.every((e) => e.product === "model-a" && e.price?.tier === "标准")).toBe(true);
  });
  it("同段原文的两档价格按各自有效期标记，旧条款不会借用新条款起始日期", () => {
    const { store } = setup(); const set = demoPrice(0.75);
    if (set.column !== "price") throw new Error("fixture");
    const base = { ...set.rows[0], excerpt: "model-a Standard input: $0.75 through December 31, 2026. $1.50 starting January 1, 2027." };
    set.rows = [{ ...base, condition: "through December 31, 2026" }, { ...base, amount: 1.5, condition: "starting January 1, 2027" }];
    store.replace(sourceById("P01")!, set, "2026-11-23T10:00:00+08:00");
    const r = retrieveEvidence(store.temporal, plan(store, { query: "model-a标准输入价", from: "2026-11-23", to: "2026-11-23", timeBasis: "valid" }));
    const current = r.evidence.find((e) => e.price?.amount === 0.75)!;
    const future = r.evidence.find((e) => e.price?.condition === "starting January 1, 2027")!;
    expect(current.validFrom).toBe(""); expect(current.validUntil).toBe("2026-12-31"); expect(current.roles).toContain("end");
    expect(future.validFrom).toBe("2027-01-01"); expect(future.validUntil).toBe(""); expect(future.roles).toContain("scheduled");
  });
});

describe("实际检索到生成接口与引用校验", () => {
  it("将多文档历史证据送入生成接口，保存回答并能重开引用", async () => {
    vi.stubEnv("OPENAI_API_KEY", "test-not-a-real-secret");
    let sent: { plan: TemporalPlan; evidence: TemporalAnswer["evidence"]; calculations: TemporalAnswer["calculations"] };
    const fetcher = vi.fn(async (_input: unknown, init?: RequestInit) => {
      const messages = JSON.parse(String(init?.body)).messages;
      sent = JSON.parse(messages[1].content);
      const claims = sent!.plan.topics.map((t) => {
        const items = sent!.evidence.filter((e) => e.topics.includes(t.id)).slice(0, 4);
        return { topic: t.id, text: `${t.label}可按所列各期原文核对，公告日期与生效安排应分别阅读。`, evidenceIds: items.map((e) => e.id), quotes: items.map((e) => ({ evidenceId: e.id, quote: e.excerpt })), calculationIds: [] };
      });
      return new Response(JSON.stringify({ choices: [{ message: { content: JSON.stringify({ claims }) } }] }));
    }) as unknown as typeof fetch;
    const { app, store } = setup(fetcher);
    const response = await post(app, "/api/ledger/temporal/ask", { query });
    expect(response.status).toBe(200);
    const answer: TemporalAnswer = await response.json();
    expect(answer.generationStatus).toBe("generated"); expect(answer.claims).toHaveLength(2);
    expect(new Set(sent!.evidence.map((e) => e.documentId)).size).toBe(3);
    expect(sent!.calculations[0].percent).toBe(-25);
    expect(await (await app.request("/api/ledger/temporal/answers/" + answer.answerId)).json()).toEqual(answer);
    const cited = answer.claims[0].evidenceIds[0]; const before = await (await app.request("/api/ledger/temporal/evidence/" + cited)).json();
    store.replace(sourceById("P01")!, demoPrice(7), "2026-12-02T10:00:00+08:00");
    expect(await (await app.request("/api/ledger/temporal/evidence/" + cited)).json()).toEqual(before);
  });
  it("伪造引用、错误逐字引文和无依据数值均被拦截", () => {
    const { store } = setup(); const p = plan(store); const r = retrieveEvidence(store.temporal, p); const e = r.evidence[0];
    for (const claim of [
      { topic: "price", text: "价格已经降至1000元。", evidenceIds: [e.id], quotes: [{ evidenceId: e.id, quote: e.excerpt }], calculationIds: [] },
      { topic: "price", text: "价格发生调整，请查看原文。", evidenceIds: ["unknown"], quotes: [{ evidenceId: "unknown", quote: "这是不存在的原始证据" }], calculationIds: [] },
      { topic: "price", text: "价格发生调整，请查看原文。", evidenceIds: [e.id], quotes: [{ evidenceId: e.id, quote: "这段文字并不在原文之中" }], calculationIds: [] },
    ]) expect(validateClaims({ claims: [claim] }, { plan: p, ...r }).errors.length).toBeGreaterThan(0);
  });
  it("所引记录的观测日期属于有效支持，不要求日期重复出现在原文中", () => {
    const { store } = setup(); const p = plan(store, { query: "model-a 输入价格", from: "2026-11-08", to: "2026-11-22" });
    const r = retrieveEvidence(store.temporal, p); const e = r.evidence.find((item) => item.kind === "price" && item.observedAt.startsWith("2026-11-15"))!;
    const claim = { topic: "price", text: "2026年11月15日观测到输入价格1.50元。", evidenceIds: [e.id], quotes: [{ evidenceId: e.id, quote: e.excerpt }], calculationIds: [] };
    expect(validateClaims({ claims: [claim] }, { plan: p, ...r }).errors).toEqual([]);
  });
  it("长Markdown原句、英文日历日期与所问模型版本号不应被误拒", () => {
    const { store } = setup(); const p = plan(store, { query: "model-a 发布公告", from: "2026-11-01", to: "2026-11-22" });
    const r = retrieveEvidence(store.temporal, p); const e = { ...r.evidence[0], title: "发布公告", excerpt: "November 17, 2026. " + "This release supports [documented tools](https://example.test/guide/tools). ".repeat(5) };
    const claim = { topic: "updates", text: "model-6.2在11月17日的公告说明了工具支持。", evidenceIds: [e.id], quotes: [{ evidenceId: e.id, quote: e.excerpt }], calculationIds: [] };
    expect(validateClaims({ claims: [claim] }, { plan: { ...p, entity: { ...p.entity, name: "model-6.2" } }, evidence: [e], calculations: [] }).errors).toEqual([]);
  });
  it("未宣布关闭日不能推出尚未关闭，晚于采样的执行状态不能由计划代替", () => {
    const { store } = setup(); const p = plan(store, { query: "model-a发布安排", from: "2026-11-01", to: "2026-12-02" });
    const e = { ...retrieveEvidence(store.temporal, p).evidence[0], excerpt: "model-a is deprecated (no shutdown date announced). Effective December 3, 2026, requests will route automatically.", validFrom: "2026-12-03" };
    const claim = (text: string) => ({ topic: "updates", text, evidenceIds: [e.id], quotes: [{ evidenceId: e.id, quote: e.excerpt }], calculationIds: [] });
    const context = { plan: p, evidence: [e], calculations: [] };
    expect(validateClaims({ claims: [claim("截至12月2日，model-a尚未关闭。") ] }, context).errors.some((s) => s.includes("关闭"))).toBe(true);
    expect(validateClaims({ claims: [claim("截至12月2日，自动路由尚未执行。") ] }, context).errors.some((s) => s.includes("实际执行"))).toBe(true);
    expect(validateClaims({ claims: [claim("公告计划12月3日路由，12月2日尚未到计划日期，实际执行状态无法确认。") ] }, context).errors).toEqual([]);
  });
  it("不能用截断片段推断整份公告没有价格条款", () => {
    const { store } = setup(); const p = plan(store, { query: "model-a发布更新", from: "2026-11-01", to: "2026-11-22" });
    const e = { ...retrieveEvidence(store.temporal, p).evidence[0], excerpt: "model-a application API supports web search, file input, and tool call", validFrom: "" };
    const claim = (text: string) => ({ topic: "updates", text, evidenceIds: [e.id], quotes: [{ evidenceId: e.id, quote: e.excerpt }], calculationIds: [] });
    const context = { plan: p, evidence: [e], calculations: [] };
    expect(validateClaims({ claims: [claim("应用API公告未涉及价格条款。") ] }, context).errors.some((s) => s.includes("保存的片段"))).toBe(true);
    expect(validateClaims({ claims: [claim("所提供的应用API公告片段未涉及价格条款。") ] }, context).errors).toEqual([]);
    expect(validateClaims({ claims: [claim("该公告发布于11月17日，未给出单独的生效日期。") ] }, context).errors.filter((s) => s.includes("生效依据"))).toEqual([]);
    expect(validateClaims({ claims: [claim("这些是发布时的功能说明，不改变旧版自动路由的计划生效日期。") ] }, context).errors.filter((s) => s.includes("生效依据"))).toEqual([]);
    expect(validateClaims({ claims: [claim("该公告仅提供标题和发布时间，未展开具体能力细节。") ] }, context).errors.some((s) => s.includes("RSS条目"))).toBe(true);
    expect(validateClaims({ claims: [claim("这不改变另一项标准输入价格条款。") ] }, context).errors.some((s) => s.includes("不影响关系"))).toBe(true);
  });
  it("1M和100万计量等价，单位换写不放过没有依据的新金额", () => {
    const { store } = setup(); const p = plan(store, { query: "model-a价格", from: "2026-11-01", to: "2026-11-22" });
    const e = { ...retrieveEvidence(store.temporal, p).evidence[0], excerpt: "model-a standard input pricing: $12.00 per 1M tokens.", price: null, validFrom: "" };
    const claim = (text: string) => ({ topic: "price", text, evidenceIds: [e.id], quotes: [{ evidenceId: e.id, quote: e.excerpt }], calculationIds: [] });
    expect(validateClaims({ claims: [claim("保存的报价为每100万tokens 12.00美元。") ] }, { plan: p, evidence: [e], calculations: [] }).errors).toEqual([]);
    expect(validateClaims({ claims: [claim("保存的报价为每100万tokens 99.00美元。") ] }, { plan: p, evidence: [e], calculations: [] }).errors.some((s) => s.includes("99"))).toBe(true);
  });
  it("同时到达的问答请求最多触发两路模型生成", async () => {
    vi.stubEnv("OPENAI_API_KEY", "test-key");
    let release!: () => void;
    const gate = new Promise<void>((resolve) => { release = resolve; });
    const fetcher = vi.fn(async () => { await gate; return new Response("unavailable", { status: 503 }); }) as unknown as typeof fetch;
    const { app } = setup(fetcher);
    const requests = Array.from({ length: 3 }, () => post(app, "/api/ledger/temporal/ask", { query }));
    try { await vi.waitFor(() => expect(fetcher).toHaveBeenCalledTimes(2)); }
    finally { release(); }
    const responses = await Promise.all(requests);
    expect(responses.map((r) => r.status).sort()).toEqual([200, 200, 429]);
  });
  it("两次生成都不合格时回退到证据，清楚区分模型生成与事实结果", async () => {
    vi.stubEnv("OPENAI_API_KEY", "test-key");
    const fetcher = vi.fn(async () => new Response(JSON.stringify({ choices: [{ message: { content: '{"claims":[{"text":"编造的回答"}]}' } }] }))) as unknown as typeof fetch;
    const { app } = setup(fetcher); const result = await (await post(app, "/api/ledger/temporal/ask", { query })).json();
    expect(result.generationStatus).toBe("fallback"); expect(result.claims).toEqual([]); expect(result.evidence.length).toBeGreaterThan(0); expect(fetcher).toHaveBeenCalledTimes(2);
  });
  it("未配置模型时保留事实，不冒充RAG生成；跨站写请求被阻止", async () => {
    vi.stubEnv("OPENAI_API_KEY", ""); const { app } = setup();
    const answer = await (await post(app, "/api/ledger/temporal/ask", { query })).json();
    expect(answer).toMatchObject({ generationStatus: "fallback", status: "partial", claims: [] });
    expect((await post(app, "/api/ledger/temporal/ask", { query }, { origin: "https://foreign.example" })).status).toBe(403);
    expect((await app.request("/api/ledger/temporal/evidence/not-a-path")).status).toBe(400);
    expect((await app.request("/api/ledger/temporal/evidence/" + "a".repeat(64))).status).toBe(404);
  });
});
