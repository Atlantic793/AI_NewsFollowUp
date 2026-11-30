import { mkdtempSync, rmSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { Hono } from "hono";
import { afterEach, describe, expect, it } from "vitest";
import { clean, sourceById, type PriceDraft } from "@followup/core";
import { mountLedger } from "../src/ledger/http.js";
import { HttpError } from "../src/http-error.js";
import type { LedgerStore } from "../src/ledger/store.js";

const resources: Array<{ store: LedgerStore; dataDir: string }> = [];
function setup() {
  const dataDir = mkdtempSync(path.join(os.tmpdir(), "hc-insights-"));
  const app = new Hono();
  app.onError((error, c) => error instanceof HttpError ? c.json({ error: { message: error.message } }, error.status) : c.json({ error: { message: error.message } }, 500));
  const store = mountLedger(app, { dataDir, now: () => new Date("2026-11-30T09:00:00+08:00"), kaggle: null, fetchImpl: (async () => { throw new Error("功能测试不能发网络请求"); }) as typeof fetch });
  resources.push({ store, dataDir });
  return { app, store };
}
afterEach(() => { for (const { store, dataDir } of resources.splice(0)) { store.close(); rmSync(dataDir, { recursive: true, force: true }); } });
const post = (app: Hono, body: unknown) => app.request("/api/ledger/cost/estimate", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) });
function seedPrice(store: LedgerStore, at: string, amount = "$2", product = "model-x") {
  const draft: PriceDraft = { kind: "api", product, tier: "标准", metric: "输入", condition: "中国大陆", price: amount, unit: "每百万 token", quota: "", reset: "", excerpt: `${product} Input ${amount} / 1M tokens` };
  store.replace(sourceById("P06")!, clean(sourceById("P06")!, { column: "price", drafts: [draft] }, at.slice(0, 10)), at);
}

describe("费用试算与历史接口", () => {
  it("使用官网原币价计算，过期行号返回404，坏参数返回400", async () => {
    const { app, store } = setup();
    seedPrice(store, "2026-11-28T09:00:00+08:00");
    const catalog = await (await app.request("/api/ledger/cost/catalog")).json();
    expect(catalog.prices[0]).toMatchObject({ amount: 2, currency: "USD" });
    const body = { inputId: catalog.prices[0].id, inputTokens: 1e6, outputTokens: 0, cachedTokens: 0, exchangeRate: 7.2 };
    const estimate = await post(app, body);
    expect(estimate.status).toBe(200);
    expect((await estimate.json()).totalCny).toBe(14.4);
    for (const bad of [null, [], { ...body, inputTokens: "1e6" }, { ...body, inputTokens: null }, { ...body, cachedTokens: 2e6 }, { ...body, exchangeRate: 0 }, { ...body, inputId: "1" }]) expect((await post(app, bad)).status).toBe(400);
    seedPrice(store, "2026-11-29T09:00:00+08:00", "$3");
    expect((await post(app, body)).status).toBe(404);
  });

  it("历史采集时刻取旧记录而非归档时刻，当前价、旧原文和日期外前值均保留", async () => {
    const { app, store } = setup();
    seedPrice(store, "2026-11-27T10:00:00+08:00");
    seedPrice(store, "2026-11-28T10:00:00+08:00", "$3");
    seedPrice(store, "2026-11-29T10:00:00+08:00", "$3");
    const history = await (await app.request("/api/ledger/history?sourceId=P06&name=model-x")).json();
    expect(history.points).toHaveLength(3);
    expect(history.points[0]).toMatchObject({ observedAt: "2026-11-27T10:00:00+08:00", archivedAt: "2026-11-28T10:00:00+08:00", baseline: true, rows: [{ amount: 2, excerpt: "model-x Input $2 / 1M tokens" }] });
    expect(history.points[1].changes).toMatchObject([{ field: "价格", oldValue: "$2", newValue: "$3" }]);
    expect(history.points[2]).toMatchObject({ current: true, changes: [], rows: [{ amount: 3 }] });
    const filtered = await (await app.request("/api/ledger/history?sourceId=P06&name=model-x&from=2026-11-28&to=2026-11-28")).json();
    expect(filtered.points).toHaveLength(1);
    expect(filtered.points[0]).toMatchObject({ baseline: false, changes: [{ oldValue: "$2", newValue: "$3" }] });
    expect(store.prices()[0].amount).toBe(3);
  });

  it("掉出的产品仍能从历史目录选择，时间线标明缺失", async () => {
    const { app, store } = setup();
    seedPrice(store, "2026-11-27T10:00:00+08:00");
    seedPrice(store, "2026-11-28T10:00:00+08:00", "$1", "model-y");
    const catalog = await (await app.request("/api/ledger/history/catalog")).json();
    expect(catalog.choices.map((choice: { name: string }) => choice.name)).toEqual(["model-x", "model-y"]);
    const history = await (await app.request("/api/ledger/history?sourceId=P06&name=model-x")).json();
    expect(history.points[1]).toMatchObject({ current: true, rows: [], changes: [{ field: "row", newValue: "掉出" }] });
  });

  it("替换失败时旧行、历史归档与差分一起回滚", () => {
    const { store } = setup();
    seedPrice(store, "2026-11-27T10:00:00+08:00");
    const source = sourceById("P06")!;
    const set = store.snapshot(source);
    if (set.column !== "price") throw new Error("测试来源错误");
    set.rows[0].product = undefined as unknown as string;
    expect(() => store.replace(source, set, "2026-11-28T10:00:00+08:00")).toThrow();
    expect(store.archived(source.id)).toBe(0);
    expect(store.prices()[0].product).toBe("model-x");
    expect(store.diffs(10)).toEqual([]);
  });

  it("榜单按来源独立回看名次与分数，不合成综合排名", async () => {
    const { app, store } = setup();
    const source = sourceById("R01")!;
    for (const [date, rank, score] of [["2026-11-27", "3", "1200"], ["2026-11-28", "1", "1300"]]) store.replace(source, clean(source, { column: "rank", drafts: [{ model: "model-x", org: "X", rank, score, votes: "100", boardDate: date, excerpt: `model-x ${rank} ${score}` }] }, date), `${date}T10:00:00+08:00`);
    const body = await (await app.request("/api/ledger/history?sourceId=R01&name=model-x")).json();
    expect(body.points[1].changes).toEqual(expect.arrayContaining([expect.objectContaining({ field: "名次", oldValue: "3", newValue: "1" }), expect.objectContaining({ field: "分数", oldValue: "1200", newValue: "1300" })]));
  });

  it.each(["sourceId=N01&name=x", "sourceId=P06", "sourceId=P06&name=x&from=2026-02-30", "sourceId=P06&name=x&from=2026-12-01&to=2026-11-01"])("拒绝无效历史参数 %s", async (query) => { expect((await setup().app.request(`/api/ledger/history?${query}`)).status).toBe(400); });

  it("事件卡片保留每条官网原文，独立事项不被共享日志地址误合并", async () => {
    const { app, store } = setup();
    for (const sourceId of ["N01", "N02"]) {
      const source = sourceById(sourceId)!;
      store.replace(source, clean(source, { column: "event", drafts: [{ type: sourceId === "N01" ? "release" : "news", title: "Introducing model-x", date: "2026-11-30", detail: "New model", url: "https://openai.com/index/model-x/", excerpt: `${sourceId}: Introducing model-x` }] }, "2026-11-30"), "2026-11-30T09:00:00+08:00");
    }
    const result = await (await app.request("/api/ledger/event-cards")).json();
    expect(result.records).toBe(2);
    expect(result.cards).toHaveLength(1);
    expect(result.cards[0].sources.map((row: { excerpt: string }) => row.excerpt).sort()).toEqual(["N01: Introducing model-x", "N02: Introducing model-x"]);
  });
});
