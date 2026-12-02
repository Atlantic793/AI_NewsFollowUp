import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";
import { clean, sourceById, type CleanedSet, type PriceDraft, type RankDraft } from "@followup/core";
import { llmBrief } from "../src/ledger/brief.js";
import { completeJson } from "../src/ledger/deepseek.js";
import { runLedger } from "../src/ledger/run.js";
import { LedgerStore } from "../src/ledger/store.js";
import { assessSnapshot } from "../src/ledger/quality.js";
import { assist } from "../src/ledger/assist.js";
import type { AppDeps } from "../src/types.js";

const dirs: string[] = [];
const stores: LedgerStore[] = [];

function setup(fetchImpl: typeof fetch, options: Partial<AppDeps> = {}) {
  const dataDir = mkdtempSync(path.join(os.tmpdir(), "hc-collection-fixes-"));
  dirs.push(dataDir);
  const deps: AppDeps = { dataDir, now: () => new Date("2026-12-01T08:00:00Z"), fetchImpl, kaggle: null, gapMs: 0, ...options };
  const store = new LedgerStore(path.join(dataDir, "headline.sqlite"));
  stores.push(store);
  return { dataDir, deps, store };
}

function modelReply(value: unknown, status = 200): Response {
  return Response.json({ choices: [{ message: { content: JSON.stringify(value) } }] }, { status });
}

const priceDraft = (overrides: Partial<PriceDraft> = {}): PriceDraft => ({
  kind: "api", product: "model-x", tier: "标准", metric: "输入", condition: "", price: "$2", unit: "每百万 token", quota: "", reset: "", excerpt: "model-x 输入 $2 / 1M tokens", ...overrides,
});

afterEach(() => {
  for (const store of stores.splice(0)) store.close();
  for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true });
  vi.unstubAllEnvs();
});

describe("采集性能与缓存回归", () => {
  it("局部标签改版的非空结果进入核验，旧数据和差分保持不变", async () => {
    vi.stubEnv("OPENAI_API_KEY", "");
    const original = readFileSync("packages/core/test/fixtures/P02-chatgpt-pricing.md", "utf8");
    let body = original;
    const { deps, store } = setup((async (input) => String(input).endsWith("robots.txt") ? new Response("", { status: 404 }) : new Response(body)) as typeof fetch);
    await runLedger(deps, store, ["P02"], () => undefined);
    const before = store.prices("P02");
    let seen = 0;
    body = original.replace(/<PricingCard/g, () => ++seen === 1 ? "<PricingCard" : "<ChangedCard");
    await runLedger(deps, store, ["P02"], () => undefined);
    expect(before.length).toBeGreaterThanOrEqual(4);
    expect(store.prices("P02")).toEqual(before);
    expect(store.diffs(100)).toHaveLength(0);
    expect(store.reviews("pending", 30, 0).items).toMatchObject([{ beforeCount: before.length, afterCount: 1 }]);
    expect(store.sources().find((source) => source.id === "P02")?.run?.error).toContain("核验工作台");
  });

  it("不同主机默认并发三路，进度按完成数和活动来源更新", async () => {
    vi.stubEnv("OPENAI_API_KEY", "");
    let active = 0;
    let maxActive = 0;
    const fetchImpl = (async () => {
      active += 1;
      maxActive = Math.max(maxActive, active);
      await new Promise((resolve) => setTimeout(resolve, 25));
      active -= 1;
      return new Response("missing", { status: 404 });
    }) as typeof fetch;
    const { deps, store } = setup(fetchImpl);
    const progress: Array<{ done: number; total: number; current: string }> = [];

    await runLedger(deps, store, ["P01", "P02", "P03", "P04"], (step) => progress.push(step));

    expect(maxActive).toBe(3);
    expect(progress.every((step) => step.done >= 0 && step.done <= step.total && step.total === 4)).toBe(true);
    expect(progress.some((step) => step.done === 0 && step.current.length > 0)).toBe(true);
    expect(progress.at(-1)).toEqual({ done: 4, total: 4, current: "" });
  });

  it("同一主机并发来源共享 robots 请求且请求开始时间保持间隔", async () => {
    vi.stubEnv("OPENAI_API_KEY", "");
    const starts: Array<{ url: string; at: number }> = [];
    const fetchImpl = (async (input: string | URL | Request) => {
      const url = String(input);
      starts.push({ url, at: Date.now() });
      return new Response("missing", { status: 404 });
    }) as typeof fetch;
    const { deps, store } = setup(fetchImpl, { gapMs: 35 });

    await runLedger(deps, store, ["P06", "N10"], () => undefined);

    const robots = starts.filter((item) => item.url === "https://api-docs.deepseek.com/robots.txt");
    const hostRequests = starts.filter((item) => new URL(item.url).host === "api-docs.deepseek.com");
    expect(robots).toHaveLength(1);
    expect(hostRequests).toHaveLength(3);
    const intervals = hostRequests.slice(1).map((item, index) => item.at - (hostRequests[index]?.at ?? item.at));
    expect(intervals.every((interval) => interval >= 20)).toBe(true);
  });

  it("生产默认同主机间隔为两秒", async () => {
    vi.stubEnv("OPENAI_API_KEY", "");
    const starts: number[] = [];
    const fetchImpl = (async () => {
      starts.push(Date.now());
      return new Response("missing", { status: 404 });
    }) as typeof fetch;
    const { deps, store } = setup(fetchImpl, { gapMs: undefined });

    await runLedger(deps, store, ["P06"], () => undefined);

    expect(starts).toHaveLength(2);
    expect((starts[1] ?? 0) - (starts[0] ?? 0)).toBeGreaterThanOrEqual(1_800);
  }, 8_000);

  it("Hugging Face README 只取前 25 条并在 TTL 内复用", async () => {
    vi.stubEnv("OPENAI_API_KEY", "");
    const models = Array.from({ length: 30 }, (_, index) => ({ id: `owner/model-${index}`, trendingScore: 100 - index, pipeline_tag: "text-generation" }));
    let readmes = 0;
    const fetchImpl = (async (input: string | URL | Request) => {
      const url = String(input);
      if (url.endsWith("/robots.txt")) return new Response("", { status: 404 });
      if (url.includes("/api/models?")) return Response.json(models);
      if (url.endsWith("/README.md")) {
        readmes += 1;
        return new Response("This model can answer questions, summarize documents, and generate helpful text for a wide range of everyday tasks.", { headers: { "content-type": "text/markdown" } });
      }
      return new Response("missing", { status: 404 });
    }) as typeof fetch;
    const { deps, store } = setup(fetchImpl);

    await runLedger(deps, store, ["H02"], () => undefined);
    await runLedger(deps, store, ["H02"], () => undefined);

    expect(readmes).toBe(25);
    expect(store.hot("H02")).toHaveLength(25);
    expect(store.hot("H02")[0]?.summary).toContain("This model can answer questions");
  });

  it("页面以 ETag 条件请求并可靠恢复 304 原文，hash 与已存行保持稳定", async () => {
    vi.stubEnv("OPENAI_API_KEY", "");
    const fixture = readFileSync("packages/core/test/fixtures/H01-github-trending.html", "utf8");
    let pageCalls = 0;
    let conditional = "";
    const fetchImpl = (async (input: string | URL | Request, init?: RequestInit) => {
      const url = String(input);
      if (url.endsWith("/robots.txt")) return new Response("", { status: 404 });
      pageCalls += 1;
      if (pageCalls === 1) return new Response(fixture, { headers: { "content-type": "text/html", etag: '"v1"', "last-modified": "Mon, 30 Nov 2026 10:00:00 GMT" } });
      conditional = new Headers(init?.headers).get("if-none-match") ?? "";
      expect(new Headers(init?.headers).get("if-modified-since")).toBe("Mon, 30 Nov 2026 10:00:00 GMT");
      return new Response(null, { status: 304 });
    }) as typeof fetch;
    const { deps, store } = setup(fetchImpl);

    await runLedger(deps, store, ["H01"], () => undefined);
    const first = store.sources().find((source) => source.id === "H01")?.run;
    await runLedger(deps, store, ["H01"], () => undefined);
    const second = store.sources().find((source) => source.id === "H01")?.run;

    expect(conditional).toBe('"v1"');
    expect(second).toMatchObject({ status: "ok", httpStatus: 304, hash: first?.hash, rawPath: first?.rawPath });
    expect(readFileSync(first?.rawPath ?? "", "utf8")).toBe(fixture);
    expect(store.hot("H01").length).toBeGreaterThan(0);
  });

  it("超出响应大小上限时失败且不存原文", async () => {
    vi.stubEnv("OPENAI_API_KEY", "");
    const fetchImpl = (async (input: string | URL | Request) => String(input).endsWith("/robots.txt")
      ? new Response("", { status: 404 })
      : new Response("x".repeat(256), { headers: { "content-type": "text/html" } })) as typeof fetch;
    const { deps, store } = setup(fetchImpl, { maxResponseBytes: 128 });

    await runLedger(deps, store, ["H01"], () => undefined);

    expect(store.sources().find((source) => source.id === "H01")?.run).toMatchObject({ status: "failed", stored: 0, rawPath: "" });
  });
});

describe("模型配置与价格补充缓存", () => {
  it("补抽和搜索概括缺省都使用项目文档的 DeepSeek/deepseek-chat 配置", async () => {
    vi.stubEnv("OPENAI_API_KEY", "test-key");
    vi.stubEnv("OPENAI_BASE_URL", "");
    vi.stubEnv("OPENAI_MODEL", "");
    const requests: Array<{ url: string; model: string }> = [];
    const fetchImpl = (async (input: string | URL | Request, init?: RequestInit) => {
      const payload = JSON.parse(String(init?.body)) as { model: string };
      requests.push({ url: String(input), model: payload.model });
      return modelReply({ gaps: [], rows: [], briefs: [] });
    }) as typeof fetch;
    const { deps } = setup(fetchImpl);

    await completeJson(deps, "system", "user");
    await llmBrief(deps, "model-x", [{ sourceId: "P06", title: "model-x", excerpt: "model-x 输入 $2" }]);

    expect(requests).toEqual([
      { url: "https://api.deepseek.com/chat/completions", model: "deepseek-chat" },
      { url: "https://api.deepseek.com/chat/completions", model: "deepseek-chat" },
    ]);
  });

  it("相同来源和原文的成功无结果缓存，provider、模型和 key 变化时隔离", async () => {
    vi.stubEnv("OPENAI_API_KEY", "key-a");
    vi.stubEnv("OPENAI_BASE_URL", "https://api.deepseek.com");
    vi.stubEnv("OPENAI_MODEL", "deepseek-chat");
    let calls = 0;
    const fetchImpl = (async () => { calls += 1; return modelReply({ gaps: [] }); }) as typeof fetch;
    const { deps } = setup(fetchImpl);
    const source = sourceById("P06")!;
    const cleaned = clean(source, { column: "price", drafts: [priceDraft()] }, "2026-12-01");
    const previous: CleanedSet = { column: "price", rows: [], rejected: [] };

    await assist(deps, source, priceDraft().excerpt, cleaned, previous);
    await assist(deps, source, priceDraft().excerpt, cleaned, previous);
    expect(calls).toBe(1);
    vi.stubEnv("OPENAI_BASE_URL", "https://api.other-provider.test/v1");
    await assist(deps, source, priceDraft().excerpt, cleaned, previous);
    vi.stubEnv("OPENAI_BASE_URL", "https://api.deepseek.com");
    vi.stubEnv("OPENAI_API_KEY", "key-b");
    await assist(deps, source, priceDraft().excerpt, cleaned, previous);
    vi.stubEnv("OPENAI_API_KEY", "key-a");
    vi.stubEnv("OPENAI_MODEL", "deepseek-reasoner");
    await assist(deps, source, priceDraft().excerpt, cleaned, previous);
    expect(calls).toBe(4);
    vi.stubEnv("OPENAI_MODEL", "deepseek-chat");
    deps.dataDir = path.join(deps.dataDir, "other-data-dir");
    await assist(deps, source, priceDraft().excerpt, cleaned, previous);
    expect(calls).toBe(5);
  });

  it("失败短退避后可恢复，并缓存成功的空补充结果", async () => {
    vi.stubEnv("OPENAI_API_KEY", "test-key");
    vi.stubEnv("OPENAI_BASE_URL", "https://api.deepseek.com");
    let calls = 0;
    const fetchImpl = (async () => {
      calls += 1;
      return calls === 1 ? new Response("unavailable", { status: 503 }) : modelReply({ gaps: [] });
    }) as typeof fetch;
    const { deps } = setup(fetchImpl, { llmFailureCacheTtlMs: 20 });
    const source = sourceById("P06")!;
    const cleaned = clean(source, { column: "price", drafts: [priceDraft()] }, "2026-12-01");
    const previous: CleanedSet = { column: "price", rows: [], rejected: [] };

    await assist(deps, source, priceDraft().excerpt, cleaned, previous);
    await assist(deps, source, priceDraft().excerpt, cleaned, previous);
    expect(calls).toBe(1);
    await new Promise((resolve) => setTimeout(resolve, 30));
    await assist(deps, source, priceDraft().excerpt, cleaned, previous);
    await assist(deps, source, priceDraft().excerpt, cleaned, previous);
    expect(calls).toBe(2);
  });
});

describe("质量快照评估", () => {
  it("价格和排名数量从 5 降到 1 时给出原因", () => {
    const priceSource = sourceById("P06")!;
    const priceRows = clean(priceSource, { column: "price", drafts: Array.from({ length: 5 }, (_, index) => priceDraft({ product: `model-${index}` })) }, "2026-12-01");
    const priceNext: CleanedSet = { column: "price", rows: priceRows.rows.slice(0, 1), rejected: [] };
    const rankSource = sourceById("R02")!;
    const rankDrafts: RankDraft[] = Array.from({ length: 5 }, (_, index) => ({ rank: String(index + 1), model: `model-${index}`, org: "", score: "50", votes: "", boardDate: "", basis: "sorted", excerpt: `model-${index} 50` }));
    const rankRows = clean(rankSource, { column: "rank", drafts: rankDrafts }, "2026-12-01");
    const rankNext: CleanedSet = { column: "rank", rows: rankRows.rows.slice(0, 1), rejected: [] };

    expect(assessSnapshot(priceRows, priceNext)).not.toEqual([]);
    expect(assessSnapshot(rankRows, rankNext)).not.toEqual([]);
  });

  it("零条仍交给既有没抽出处理，动态列表变化和异常不触发快照告警", () => {
    const hot: CleanedSet = { column: "hot", rows: Array.from({ length: 5 }, (_, index) => ({ rank: index + 1, title: `model-${index}`, url: "", heat: "", summary: "", excerpt: "", brief: "" })), rejected: [] };
    const hotNext: CleanedSet = { column: "hot", rows: hot.rows.slice(0, 1), rejected: [] };
    const events: CleanedSet = { column: "event", rows: Array.from({ length: 5 }, (_, index) => ({ type: "news" as const, title: `event-${index}`, date: "2026-12-01", detail: "", url: "", excerpt: "", brief: "" })), rejected: [] };
    const eventsNext: CleanedSet = { column: "event", rows: events.rows.slice(0, 1), rejected: [] };
    const prices: CleanedSet = { column: "price", rows: [], rejected: [] };
    const priceSource = sourceById("P06")!;
    const priceBaseline = clean(priceSource, { column: "price", drafts: Array.from({ length: 5 }, (_, index) => priceDraft({ product: `model-${index}` })) }, "2026-12-01");
    const noPrices: CleanedSet = { column: "price", rows: [], rejected: [] };
    expect(assessSnapshot(hot, hotNext)).toEqual([]);
    expect(assessSnapshot(events, eventsNext)).toEqual([]);
    expect(assessSnapshot(priceBaseline, noPrices)).toEqual([]);
    expect(assessSnapshot(prices, prices)).toEqual([]);
  });

  it("价目和排名关键字段异常会给出可读原因", () => {
    const priceSource = sourceById("P06")!;
    const prices = clean(priceSource, { column: "price", drafts: [priceDraft()] }, "2026-12-01");
    const invalidPrices: CleanedSet = { column: "price", rows: [{ ...prices.rows[0]!, metric: "" }], rejected: [] };
    const rankSource = sourceById("R02")!;
    const rankRows = clean(rankSource, { column: "rank", drafts: [{ rank: "1", model: "model-x", org: "", score: "50", votes: "", boardDate: "", basis: "sorted", excerpt: "model-x 50" }] }, "2026-12-01");
    const invalidRanks: CleanedSet = { column: "rank", rows: [{ ...rankRows.rows[0]!, scoreValue: Number.NaN }], rejected: [] };
    expect(assessSnapshot(prices, invalidPrices).length).toBeGreaterThan(0);
    expect(assessSnapshot(rankRows, invalidRanks).length).toBeGreaterThan(0);
  });
});
