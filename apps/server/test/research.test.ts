import { mkdtempSync, mkdirSync, rmSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { DatabaseSync } from "node:sqlite";
import { Hono } from "hono";
import { afterEach, describe, expect, it } from "vitest";
import { clean, sourceById, type CleanedSet, type PriceDraft } from "@followup/core";
import { mountLedger } from "../src/ledger/http.js";
import { LedgerStore } from "../src/ledger/store.js";
import { HttpError } from "../src/http-error.js";

const resources: Array<{ store: LedgerStore; dir: string }> = [];
function setup() {
  const dir = mkdtempSync(path.join(os.tmpdir(), "hc-research-"));
  const app = new Hono();
  app.onError((e, c) => c.json({ error: { message: e.message } }, e instanceof HttpError ? e.status : 500));
  const store = mountLedger(app, { dataDir: dir, now: () => new Date("2026-12-01T04:00:00Z"), gapMs: 0, kaggle: null, fetchImpl: (async () => { throw new Error("不得访问网络"); }) as typeof fetch });
  resources.push({ store, dir });
  return { app, store, dir };
}
afterEach(() => { for (const { store, dir } of resources.splice(0)) { store.close(); rmSync(dir, { recursive: true, force: true }); } });
const post = (app: Hono, url: string, body: unknown) => app.request(url, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) });
function priceSet(names: string[], amount = "$2"): CleanedSet {
  const drafts: PriceDraft[] = names.map((product) => ({ kind: "api", product, tier: "标准", metric: "输入", condition: "", price: amount, unit: "每百万 token", quota: "", reset: "", excerpt: product + " Input " + amount + " / 1M tokens" }));
  return clean(sourceById("P06")!, { column: "price", drafts }, "2026-12-01");
}
function eventSet(title: string, detail = "发布 model-x", date = "2026-11-30") {
  return clean(sourceById("N02")!, { column: "event", drafts: [{ type: "news", title, date, detail, url: "https://openai.com/news/example", excerpt: title + " 原文：" + detail }] }, "2026-12-01");
}

describe("异常快照核验与变化证据", () => {
  it("待核验不改变当前表；确认后完整更新并保留前后原文", async () => {
    const { app, store, dir } = setup();
    const source = sourceById("P06")!;
    store.replace(source, priceSet(["model-a", "model-b", "model-c"]), "2026-11-30T12:00:00+08:00");
    const rawPath = path.join(dir, "raw", "candidate.md");
    mkdirSync(path.dirname(rawPath)); writeFileSync(rawPath, "候选页面原文");
    const review = store.stageReview(source, priceSet(["model-a"], "$3"), "2026-12-01T10:00:00+08:00", { hash: "one", rawPath }, ["条目骤降"]);
    expect(store.prices()).toHaveLength(3);
    expect(store.diffs(10)).toHaveLength(0);
    const pending = await (await app.request("/api/ledger/reviews")).json();
    expect(pending).toMatchObject({ total: 1, items: [{ id: review.id, beforeCount: 3, afterCount: 1, status: "pending" }] });
    const detail = await (await app.request("/api/ledger/reviews/" + review.id)).json();
    expect(detail.before.rows[0].excerpt).toContain("$2");
    expect(detail.after.rows[0].excerpt).toContain("$3");
    expect(detail).not.toHaveProperty("rawPath");
    expect(await (await app.request("/api/ledger/reviews/" + review.id + "/raw")).text()).toBe("候选页面原文");
    expect((await post(app, "/api/ledger/reviews/" + review.id + "/resolve", { action: "accept" })).status).toBe(200);
    expect(store.prices()).toHaveLength(1);
    expect(store.prices()[0].amount).toBe(3);
    expect(store.sources().find((entry) => entry.id === "P06")?.run?.status).toBe("ok");
    expect(store.review(review.id)?.review.status).toBe("accepted");
    expect((await post(app, "/api/ledger/reviews/" + review.id + "/resolve", { action: "accept" })).status).toBe(409);
    const diff = store.diffs(10).find((item) => item.field === "价格")!;
    expect(store.changeDetail(diff.id)).toMatchObject({ before: { price: "$2" }, after: { price: "$3" } });
    expect((await post(app, "/api/ledger/changes/" + diff.id + "/review", { status: "ignored" })).status).toBe(200);
    expect(store.highlightsOn("2026-12-01").some((item) => item.id === diff.id)).toBe(false);
    expect(store.changeDetail(diff.id)?.change.reviewStatus).toBe("ignored");
  });

  it("忽略候选保持旧表，同一候选不反复出现；新有效数据使旧候选失效", async () => {
    const { app, store } = setup();
    const source = sourceById("P06")!;
    store.replace(source, priceSet(["model-a", "model-b"]), "2026-11-30T12:00:00+08:00");
    const candidate = priceSet(["model-a"]);
    const first = store.stageReview(source, candidate, "2026-12-01T10:00:00+08:00", { hash: "one", rawPath: "" }, ["减少"]);
    expect((await post(app, "/api/ledger/reviews/" + first.id + "/resolve", { action: "ignore" })).status).toBe(200);
    expect(store.prices()).toHaveLength(2);
    expect(store.stageReview(source, candidate, "2026-12-01T11:00:00+08:00", { hash: "one", rawPath: "" }, ["减少"])).toEqual({ id: first.id, status: "ignored" });
    const second = store.stageReview(source, priceSet(["model-a"], "$3"), "2026-12-01T11:01:00+08:00", { hash: "one", rawPath: "" }, ["减少"]);
    expect(second.status).toBe("pending");
    expect(second.id).not.toBe(first.id);
    store.replace(source, priceSet(["model-a", "model-b"], "$4"), "2026-12-01T11:02:00+08:00");
    expect((await post(app, "/api/ledger/reviews/" + second.id + "/resolve", { action: "accept" })).status).toBe(409);
    expect(store.prices().every((row) => row.amount === 4)).toBe(true);
  });

  it("原文端点拒绝 raw 同前缀的兄弟目录", async () => {
    const { app, store, dir } = setup();
    mkdirSync(path.join(dir, "raw")); mkdirSync(path.join(dir, "raw-other"));
    const rawPath = path.join(dir, "raw-other", "private.txt"); writeFileSync(rawPath, "不可返回");
    const source = sourceById("P06")!;
    store.replace(source, priceSet(["model-a"]), "2026-11-30");
    const item = store.stageReview(source, priceSet(["model-b"]), "2026-12-01", { hash: "one", rawPath }, ["异常"]);
    expect((await app.request("/api/ledger/reviews/" + item.id + "/raw")).status).toBe(404);
  });
});

describe("历史分页与事件库", () => {
  it("历史默认只返回最近30份，翻页保留前值，按北京时间筛选", async () => {
    const { app, store } = setup();
    for (let day = 1; day <= 40; day++) {
      const at = new Date(Date.UTC(2026, 9, day, 16)).toISOString();
      store.replace(sourceById("P06")!, priceSet(["model-a"], "$" + day), at);
    }
    const query = "/api/ledger/history?sourceId=P06&name=model-a";
    const latest = await (await app.request(query)).json();
    expect(latest).toMatchObject({ total: 40, limit: 30, offset: 0, hasMore: true });
    expect(latest.points).toHaveLength(30);
    expect(latest.points[0]).toMatchObject({ baseline: false, changes: [{ oldValue: "$10", newValue: "$11" }] });
    const older = await (await app.request(query + "&offset=30")).json();
    expect(older.points).toHaveLength(10);
    expect(older.points[0].baseline).toBe(true);
    expect(older.hasMore).toBe(false);
    const filtered = await (await app.request(query + "&from=2026-10-03&to=2026-10-03")).json();
    expect(filtered.points).toHaveLength(1);
    expect(filtered.points[0].rows[0].amount).toBe(2);
  });

  it("事件滚出后仍可检索导出，同一事件保留修订原文且不重复建档", async () => {
    const { app, store } = setup();
    const source = sourceById("N02")!;
    store.replace(source, eventSet("Introducing model-x", "第一版"), "2026-11-30T10:00:00+08:00");
    store.replace(source, eventSet("Introducing model-x", "第二版"), "2026-12-01T10:00:00+08:00");
    store.replace(source, eventSet("Introducing model-y"), "2026-12-01T11:00:00+08:00");
    const result = await (await app.request("/api/ledger/event-library?q=model-x&vendor=OpenAI")).json();
    expect(result.total).toBe(2); // model-y 的正文仍明确提到 model-x。
    const old = result.items.find((row: { title: string }) => row.title === "Introducing model-x");
    expect(old).toMatchObject({ active: false, firstSeenAt: "2026-11-30T10:00:00+08:00", lastSeenAt: "2026-12-01T10:00:00+08:00", detail: "第二版" });
    const detail = await (await app.request("/api/ledger/event-library/" + old.archiveId)).json();
    expect(detail.revisions.map((revision: { row: { detail: string } }) => revision.row.detail)).toEqual(["第一版", "第二版"]);
    const download = await app.request("/api/ledger/event-library/export?format=json&q=Introducing%20model-x");
    expect(download.headers.get("content-disposition")).toContain("attachment");
    expect(await download.json()).toMatchObject({ total: 1, items: [{ title: "Introducing model-x", active: false }] });
    expect((await app.request("/api/ledger/event-library/export?format=csv")).headers.get("content-type")).toContain("text/csv");
    expect(await (await app.request("/api/ledger/event-library/export?format=md")).text()).toContain("已滚出当前列表");
  });

  it.each(["/api/ledger/history?sourceId=P06&name=x&limit=0", "/api/ledger/reviews?status=bad", "/api/ledger/reviews/0", "/api/ledger/event-library?from=2026-02-30", "/api/ledger/event-library?type=bad", "/api/ledger/event-library/export?format=html"])("拒绝坏参数 %s", async (url) => { expect((await setup().app.request(url)).status).toBe(400); });
});

it("v5归档无损建索引，旧事件可找回，重复启动不重复迁移", () => {
  const dir = mkdtempSync(path.join(os.tmpdir(), "hc-migrate-"));
  const file = path.join(dir, "headline.sqlite");
  const old = new DatabaseSync(file);
  old.exec("CREATE TABLE row_archive(id INTEGER PRIMARY KEY AUTOINCREMENT,source_id TEXT NOT NULL,column_kind TEXT NOT NULL,archived_at TEXT NOT NULL,payload TEXT NOT NULL); PRAGMA user_version=5");
  const prices = priceSet(["old-model"]).rows.map((row) => ({ ...row, fetchedAt: "2026-11-01T12:00:00+08:00" }));
  const events = eventSet("Old model launch").rows.map((row) => ({ ...row, id: 1, sourceId: "N02", vendor: "OpenAI", fetchedAt: "2026-11-01T12:00:00+08:00" }));
  old.prepare("INSERT INTO row_archive(source_id,column_kind,archived_at,payload) VALUES(?,?,?,?)").run("P06", "price", "2026-11-02", JSON.stringify(prices));
  old.prepare("INSERT INTO row_archive(source_id,column_kind,archived_at,payload) VALUES(?,?,?,?)").run("N02", "event", "2026-11-02", JSON.stringify(events));
  old.close();
  let store = new LedgerStore(file);
  expect(store.historyChoices()).toMatchObject([{ sourceId: "P06", name: "old-model" }]);
  expect(store.eventLibrary().items).toMatchObject([{ title: "Old model launch", active: false }]);
  expect(store.archived("P06")).toBe(1);
  store.close();
  store = new LedgerStore(file);
  expect(store.eventLibrary().total).toBe(1);
  expect(store.historyChoices()).toHaveLength(1);
  resources.push({ store, dir });
});
