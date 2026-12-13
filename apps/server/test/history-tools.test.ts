import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { DatabaseSync } from "node:sqlite";
import { Hono } from "hono";
import { afterEach, describe, expect, it, vi } from "vitest";
import { sourceById, type QuoteComparison, type TemporalAnswer, type TemporalStreamEvent } from "@followup/core";
import { HttpError } from "../src/http-error.js";
import { LedgerStore } from "../src/ledger/store.js";
import { mountLedger } from "../src/ledger/http.js";
import { temporalEntities } from "../src/ledger/models.js";
import { runLedger } from "../src/ledger/run.js";
import { readRawPreview } from "../src/ledger/raw.js";
import { demoPrice, seedTemporalDemo } from "./fixtures/temporal.js";

const dirs: string[] = [], opened = new Set<LedgerStore>();
const price = sourceById("P01")!;
const query = "model-a 在11月8—22日的输入价格和调用限制有哪些变化，哪些已经生效？";
const api = "/api/ledger/temporal/";
const compare = "/api/ledger/history/compare?sourceId=P01&name=model-a";
const stream = { accept: "application/x-ndjson" };

function setup(fetchImpl: typeof fetch = async () => { throw new Error("禁止联网"); }) {
  vi.stubEnv("OPENAI_API_KEY", "");
  const dir = mkdtempSync(path.join(tmpdir(), "hc-tools-"));
  dirs.push(dir);
  const app = new Hono();
  app.onError((error, context) => context.json({ error: { message: error.message } }, error instanceof HttpError ? error.status : 500));
  const deps = { dataDir: dir, now: () => new Date("2026-12-02T18:00:00Z"), fetchImpl, kaggle: null, gapMs: 0 };
  const store = mountLedger(app, deps);
  opened.add(store);
  seedTemporalDemo(store);
  const get = async (url: string) => {
    const response = await app.request(url);
    expect(response.status).toBe(200);
    return response.json();
  };
  const post = (endpoint: string, value: unknown, headers: Record<string, string> = {}) => app.request(api + endpoint, {
    method: "POST", headers: { "content-type": "application/json", ...headers }, body: JSON.stringify(value),
  });
  return { app, get, post, store, deps, dir, file: path.join(dir, "headline.sqlite") };
}

afterEach(() => {
  vi.unstubAllEnvs();
  for (const store of opened) store.close();
  opened.clear();
  for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true });
});

describe("双日期报价与精简列表", () => {
  it("按北京时间取所选日最后一次完整快照，未采样日不沿用旧值", async () => {
    const { get, store, app } = setup();
    const timeline = vi.spyOn(store, "snapshotPage");
    const calendar = await get("/api/ledger/history/samples?sourceId=P01");
    expect(calendar.samples.map((entry: { day: string }) => entry.day)).toEqual(["2026-11-22", "2026-11-15", "2026-11-08"]);
    expect((await app.request("/api/ledger/history/samples?sourceId=R01")).status).toBe(400);
    expect(timeline).not.toHaveBeenCalled();
    const result: QuoteComparison = await get(compare + "&from=2026-11-08&to=2026-11-22");
    expect(result.pairs).toMatchObject([{ delta: -.5, percent: -25, before: { amount: 2 }, after: { amount: 1.5 } }]);
    expect(result.pairs[0].before?.excerpt).toContain("2.00");
    store.replace(price, demoPrice(3), "2026-11-23T15:15:00Z");
    store.replace(price, demoPrice(4), "2026-11-23T15:59:59Z");
    store.replace(price, demoPrice(6), "2026-11-23T16:00:00Z");
    const pair = (await get(compare + "&from=2026-11-23&to=2026-11-24")).pairs[0];
    expect(pair).toMatchObject({ before: { amount: 4 }, after: { amount: 6 }, delta: 2, percent: 50 });
    const gap = await get(compare + "&from=2026-11-13&to=2026-11-23");
    expect(gap.firstAt).toBe("");
    expect(gap.pairs[0]).toMatchObject({ before: null, delta: null, percent: null });
    for (const args of ["&from=2026-11-22&to=2026-11-22", "&from=2026-11-22&to=2026-11-21", "&from=2026-02-30&to=2026-11-22", ""]) {
      expect((await app.request(compare + args)).status).toBe(400);
    }
    expect((await app.request(compare.replace("P01", "N02") + "&from=2026-11-08&to=2026-11-22")).status).toBe(400);
  });

  it("同一来源缺项或过期时不计算，失败和公告单独呈现", async () => {
    const { get, store } = setup();
    store.temporal.recordOutcome("P01", "2026-11-17T18:01:00Z", "failed");
    store.replace(price, demoPrice(1.6, "another"), "2026-11-23T10:00:00+08:00");
    const missing = await get(compare + "&from=2026-11-08&to=2026-11-23");
    expect(missing.lastAt).toBeTruthy();
    expect(missing.pairs).toMatchObject([{ delta: null, after: null }]);
    const old = demoPrice(2, "model-a", "through November 30, 2026");
    store.replace(price, old, "2026-11-24T10:00:00+08:00");
    store.replace(price, old, "2026-12-01T10:00:00+08:00");
    expect((await get(compare + "&from=2026-11-24&to=2026-12-01")).pairs[0]).toMatchObject({ delta: null, reason: expect.stringContaining("截止日期") });
    const history = await get("/api/ledger/history?sourceId=P01&name=model-a");
    expect(history.samples).toContainEqual({ day: "2026-11-18", successes: 0, failures: 1 });
    expect(history.notices.length).toBeGreaterThan(0);
    expect(await get("/api/ledger/home?days=7")).toMatchObject({ outsideValidity: 1, prices: [], covered: 0 });
    expect((await get("/api/ledger/column/price")).rows).toHaveLength(1);
  });

  it("额度或重置不同的两份价格在时序问答中同样不计算差额", async () => {
    const { store, post } = setup();
    const first = demoPrice(5), last = demoPrice(7);
    if (first.column !== "price" || last.column !== "price") throw new Error("测试需要价格快照");
    Object.assign(first.rows[0], { quota: "100 次", reset: "每天" });
    Object.assign(last.rows[0], { quota: "100 次", reset: "每周" });
    store.replace(price, first, "2026-11-23T12:00:00Z");
    store.replace(price, last, "2026-11-24T12:00:00Z");
    const answer = await (await post("ask", { query: "model-a 输入价格有何变化？", from: "2026-11-23", to: "2026-11-24" })).json();
    expect(answer.calculations).toEqual([]);
    expect(answer.evidence.some((e: { price?: { reset: string } }) => e.price?.reset === "每周")).toBe(true);
  });

  it("摘要无原文，按行返回原币、来源和条件，旧编号不串行", async () => {
    const { get, app, store } = setup();
    const [full] = (await get("/api/ledger/column/price")).rows;
    const [summary] = (await get("/api/ledger/column/price?view=summary")).rows;
    const [cost] = (await get("/api/ledger/cost/catalog?view=summary")).prices;
    for (const item of [summary, cost]) {
      expect(item.id).toBe(full.id);
      for (const field of ["excerpt", "provenance", "brief", "comparison", "page"]) expect(item).not.toHaveProperty(field);
    }
    expect(await get("/api/ledger/prices/" + full.id)).toEqual(full);
    store.replace(price, demoPrice(8), "2026-11-23T00:10:00+08:00");
    expect((await app.request("/api/ledger/prices/" + full.id)).status).toBe(404);
    expect((await app.request("/api/ledger/prices/0")).status).toBe(400);
    expect((await app.request("/api/ledger/home?days=2")).status).toBe(400);
    const recent = await get("/api/ledger/home?days=30");
    expect(recent.highlights.length).toBeGreaterThan(0);
    expect(recent.sourceCoverage).toHaveLength(recent.freshness.enabled);
    expect(recent.sourceCoverage.find((s: { id: string }) => s.id === "P01")).toEqual({
      id: "P01", label: price.label, vendor: price.vendor, column: "price", status: null, lastDay: "", inRange: false,
    });
    const today = await get("/api/ledger/home");
    expect(today.highlights.length).toBe(0);
    expect(today.latestChange).toMatchObject({ sourceId: "P01" });
    expect((await get("/api/ledger/column/price?day=2026-11-23")).diffs[0].id).toBe(today.latestChange.id);
  });
});

describe("分段问答与回答目录", () => {
  it("同日重复观测超过候选上限时仍保留前日、首日和状态日，查询早期区间不受影响", async () => {
    const { post, file } = setup();
    const db = new DatabaseSync(file);
    try {
      db.exec(`WITH RECURSIVE many(i) AS (VALUES(1) UNION ALL SELECT i+1 FROM many WHERE i<4010),
        latest AS (SELECT unit_id FROM temporal_observations WHERE source_id='P01' ORDER BY observed_at DESC LIMIT 1)
        INSERT INTO temporal_observations SELECT hex(randomblob(32)),unit_id,'P01',
          strftime('%Y-%m-%dT%H:%M:%fZ','2026-11-22 04:00:00','+'||i||' seconds'),'', 'collected' FROM many,latest`);
    } finally { db.close(); }
    const answer: TemporalAnswer = await (await post("ask", { query, timeBasis: "observed" })).json();
    expect(answer.calculations).toMatchObject([{ before: 2, after: 1.5, delta: -.5 }]);
    expect(answer.coverage.truncated).toBe(true);
    expect(answer.evidence.some((e) => e.observedAt === "2026-11-22T05:06:50.000Z")).toBe(true);
    expect(answer.evidence.some((e) => e.kind === "event")).toBe(true);
    const early: TemporalAnswer = await (await post("ask", { query, from: "2026-11-09", to: "2026-11-16", timeBasis: "observed" })).json();
    expect(early.coverage.truncated).toBe(false);
    expect(early.calculations).toMatchObject([{ before: 2, after: 1.5 }]);
  });

  it("生成还在等待时能读取计划和依据，流取消释放名额且不落库", async () => {
    let aborted = 0;
    const { post, get } = setup(async (_url, init) => new Promise<Response>((_resolve, reject) => {
      init?.signal?.addEventListener("abort", () => { aborted++; reject(new Error("模拟取消")); }, { once: true });
    }));
    vi.stubEnv("OPENAI_API_KEY", "test-only");
    const one = await post("ask", { query }, stream), two = await post("ask", { query }, stream);
    expect(one.headers.get("content-type")).toContain("application/x-ndjson");
    const reader = one.body!.getReader();
    const next = async () => JSON.parse(new TextDecoder().decode((await reader.read()).value)) as TemporalStreamEvent;
    expect(await next()).toMatchObject({ type: "plan", plan: { from: "2026-11-08", to: "2026-11-22" } });
    const event = await next();
    expect(event).toMatchObject({ type: "evidence", preview: { coverage: { missing: [] }, calculations: [{ percent: -25 }], process: { selected: expect.any(Number) } } });
    expect((await post("ask", { query })).status).toBe(429);
    await reader.cancel();
    await two.body!.cancel();
    await vi.waitFor(() => expect(aborted).toBe(2));
    expect((await get(api + "answers")).total).toBe(0);
    vi.stubEnv("OPENAI_API_KEY", "");
    expect((await post("ask", { query })).status).toBe(200);
  });

  it("模型超时回退保留事实，不向前端泄露内部请求体或密钥", async () => {
    const { post } = setup(async () => { throw new DOMException("模拟超时", "TimeoutError"); });
    vi.stubEnv("OPENAI_API_KEY", "private-test-token");
    const text = await (await post("ask", { query }, stream)).text();
    const events = text.trim().split("\n").map((line) => JSON.parse(line));
    expect(events.map((e) => e.type)).toEqual(["plan", "evidence", "answer"]);
    expect(events[2].answer).toMatchObject({ generationStatus: "fallback", process: { attempts: [{ outcome: "unavailable" }] } });
    expect(events[2].answer.evidence).toEqual(events[1].preview.evidence);
    expect(text).not.toMatch(/private-test-token|promptVersion|validationErrors|"trace"/u);
    const clarification = await post("ask", { query: "价格是多少？" }, stream);
    expect(await clarification.json()).toMatchObject({ status: "needs_clarification" });
  });

  it("保存、按北京时间检索、分页、收藏及重开互相独立", async () => {
    const { post, get, app } = setup();
    const a: TemporalAnswer = await (await post("ask", { query })).json();
    await post("ask", { query: "model-a 在2026年10月1日的输入价格？" });
    expect((await get(api + "answers?q=MODEL-A&from=2026-12-03&to=2026-12-03&limit=1")).total).toBe(2);
    expect((await get(api + "answers?offset=1&limit=1")).items).toHaveLength(1);
    expect((await get(api + "answers?to=2026-12-02")).total).toBe(0);
    expect((await post("answers/" + a.answerId + "/favorite", { favorite: true })).status).toBe(200);
    const list = await get(api + "answers?favorite=1&q=OpenAI");
    expect(list.items).toMatchObject([{ id: a.answerId, favorite: true }]);
    expect(list.items[0]).not.toHaveProperty("evidence");
    expect(await get(api + "answers/" + a.answerId + "?view=record")).toEqual({ result: a, favorite: true });
    expect(await get(api + "answers/" + a.answerId)).toEqual(a);
    await post("answers/" + a.answerId + "/favorite", { favorite: false });
    expect((await get(api + "answers?favorite=1")).total).toBe(0);
    expect((await post("answers/" + a.answerId + "/favorite", { favorite: "yes" })).status).toBe(400);
    expect((await app.request(api + "answers?favorite=all")).status).toBe(400);
    expect((await app.request(api + "answers?from=2026-12-02&to=2026-11-01")).status).toBe(400);
  });

  it("四个演示和离线实验可直接读取，不新增用户历史，不公开生成轨迹", async () => {
    const { get, app } = setup();
    for (const id of ["Q01", "Q29", "Q30", "Q35"]) {
      const demo = await get(api + "demo/" + id);
      expect(demo.result.status).toBe(id === "Q35" ? "needs_clarification" : id === "Q30" ? "insufficient" : "answered");
      expect(JSON.stringify(demo)).not.toMatch(/promptVersion|"trace"|modelRequests|validationReplay/);
    }
    expect((await app.request(api + "demo/Q02")).status).toBe(404);
    const experiment = await get(api + "contrast");
    expect(experiment.cases).toHaveLength(15);
    expect(experiment.totals.temporal.negative).toBe(3);
    expect((await get(api + "answers")).total).toBe(0);
  });
});

describe("归档、迁移与实体缓存", () => {
  it("7 版完整归档与旧问答升级后仍可重开，两次重启不重复，保留收藏", async () => {
    const { file, post, store } = setup();
    const answer: TemporalAnswer = await (await post("ask", { query })).json();
    const before = store.snapshots(price.id);
    store.close(); opened.delete(store);
    const db = new DatabaseSync(file);
    try {
      db.exec(`DROP VIEW archive_readable; DROP INDEX archive_versions; DROP TABLE answer_catalog;
        ALTER TABLE row_archive DROP COLUMN content_hash;
        ALTER TABLE row_archive DROP COLUMN reused_from;
        ALTER TABLE row_archive DROP COLUMN row_ids;
        UPDATE temporal_answers SET payload=json_remove(payload,'$.process');
        PRAGMA user_version=7;`);
    } finally { db.close(); }
    for (let i = 0; i < 2; i++) {
      const upgraded = new LedgerStore(file);
      try {
        expect(upgraded.snapshots(price.id)).toEqual(before);
        const list = upgraded.temporal.answers({ q: "model-a", favorite: i === 1, from: "", to: "", limit: 10, offset: 0 });
        expect(list.items).toHaveLength(1);
        expect(list.items[0]).toMatchObject({ id: answer.answerId, favorite: Boolean(i) });
        expect(upgraded.temporal.answer(answer.answerId)?.evidence).toEqual(answer.evidence);
        upgraded.temporal.favorite(answer.answerId, true);
      } finally { upgraded.close(); }
    }
  });

  it("A→B→A 与连续同价复用正文，保留每轮行号和独立观测，重建索引结果一致", () => {
    const { file, store } = setup();
    for (const [i, value] of [2, 2, 8].entries()) store.replace(price, demoPrice(value), `2026-11-${23 + i}T10:00:00+08:00`);
    const points = store.snapshots(price.id);
    expect(points.map((p) => "amount" in p.rows[0] ? p.rows[0].amount : null)).toEqual([2, 1.5, 1.5, 2, 2, 8]);
    expect(new Set(points.map((p) => p.rows[0].id)).size).toBe(6);
    expect(points.map((p) => p.rows[0].fetchedAt)).toEqual(points.map((p) => p.observedAt));
    const db = new DatabaseSync(file);
    try {
      expect(db.prepare("SELECT COUNT(*) AS n FROM row_archive WHERE source_id='P01' AND reused_from IS NOT NULL AND payload='[]'").get()?.n).toBe(3);
      db.exec("DELETE FROM settings WHERE key IN ('temporal_index_v1','history_index_v1','event_library_v1')");
    } finally { db.close(); }
    const reopened = new LedgerStore(file);
    try {
      expect(reopened.snapshots(price.id)).toEqual(points);
      expect(reopened.temporal.candidates(["model-a"], "OpenAI").items.filter((e) => e.kind === "price")).toHaveLength(6);
    } finally { reopened.close(); }
  });

  it("跨天采到的相同原始文件共用一份，仍可通过历史记录读取", async () => {
    const { deps, store, file } = setup();
    const html = readFileSync("packages/core/test/fixtures/P06-deepseek-pricing.html", "utf8");
    for (const day of ["01", "02"]) {
      await runLedger({ ...deps, now: () => new Date(`2026-12-${day}T01:00:00Z`),
        fetchImpl: async (url) => new Response(String(url).endsWith("robots.txt") ? "" : html) }, store, ["P06"], () => undefined);
    }
    const db = new DatabaseSync(file, { readOnly: true });
    try {
      const runs = db.prepare("SELECT raw_path FROM runs WHERE source_id='P06'").all();
      expect(runs).toHaveLength(2);
      expect(runs[0].raw_path).toBe(runs[1].raw_path);
      expect(await readRawPreview(deps.dataDir, String(runs[0].raw_path))).toBe(html);
      // 仅在临时库模拟一次写入中断。
      writeFileSync(String(runs[0].raw_path), "partial");
      await runLedger({ ...deps, now: () => new Date("2026-12-03T01:00:00Z"),
        fetchImpl: async (url) => new Response(String(url).endsWith("robots.txt") ? "" : html) }, store, ["P06"], () => undefined);
      const restored = db.prepare("SELECT raw_path FROM runs WHERE source_id='P06' ORDER BY id DESC LIMIT 1").get()!;
      expect(await readRawPreview(deps.dataDir, String(restored.raw_path))).toBe(html);
      expect(readFileSync(String(runs[0].raw_path), "utf8")).toBe("partial");
    } finally { db.close(); }
  });

  it("命中缓存不再构建实体，别名、本库换行及另一连接写入均失效", () => {
    const { store, file } = setup();
    const read = vi.spyOn(store, "historyChoices");
    const [model] = temporalEntities(store);
    temporalEntities(store);
    expect(read).toHaveBeenCalledTimes(1);
    store.addModelAlias(model.id, "demo-alias");
    expect(temporalEntities(store).find((e) => e.id === model.id)?.aliases).toContain("demo-alias");
    store.removeModelAlias(model.id, "demo-alias");
    expect(temporalEntities(store).find((e) => e.id === model.id)?.aliases).not.toContain("demo-alias");
    store.replace(price, demoPrice(1, "model-b"), "2026-11-23T00:00:00Z");
    expect(temporalEntities(store).map((e) => e.name)).toContain("model-b");
    const external = new LedgerStore(file);
    try { external.replace(price, demoPrice(3, "model-c"), "2026-11-24T00:00:00Z"); }
    finally { external.close(); }
    expect(temporalEntities(store).map((e) => e.name)).toContain("model-c");
  });
});
