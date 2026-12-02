import { Hono } from "hono";
import { describe, expect, it } from "vitest";
import { watchHits } from "@followup/core";
import { HttpError } from "../src/http-error.js";
import { mountModels, type ArchiveEvent, type EventIndexEntry, type ModelHistoryChoice, type ProfileStore } from "../src/ledger/models.js";
import type { EventView, PriceView, RankView } from "../src/ledger/store.js";

interface Seed {
  prices?: PriceView[];
  ranks?: RankView[];
  choices?: ModelHistoryChoice[];
  aliases?: Array<{ profileId: string; alias: string }>;
  events?: ArchiveEvent[];
  eventIndex?: EventIndexEntry[];
}

function price(product: string, vendor = "OpenAI", kind: "api" | "plan" = "api"): PriceView {
  return {
    id: 1,
    sourceId: "P01",
    kind,
    product,
    vendor,
    page: "https://example.com/prices",
    fetchedAt: "2026-12-01T08:00:00+08:00",
    tier: "标准",
    metric: "输入",
    condition: "官网原条件",
    price: "$2",
    amount: 2,
    currency: "USD",
    unit: "每百万 token",
    quota: "",
    reset: "",
    excerpt: product + " 原始报价",
    brief: "原始摘要",
  };
}

function rank(model: string, org = "OpenAI", board = "Model Arena", sourceId = "R01"): RankView {
  return {
    id: 1,
    sourceId,
    model,
    org,
    board,
    page: "https://example.com/rank",
    fetchedAt: "2026-12-01T09:00:00+08:00",
    rank: 1,
    score: "1200",
    scoreValue: 1200,
    votes: "100",
    boardDate: "2026-12-01",
    basis: "printed",
    excerpt: model + " 榜单原文",
    brief: "榜单原文摘要",
  };
}

function archiveEvent(archiveId: number, title: string, detail = "release notes", lastSeenAt = "2026-12-01T10:00:00+08:00"): ArchiveEvent {
  const base: EventView = {
    id: archiveId,
    sourceId: "N01",
    vendor: "OpenAI",
    basis: "official",
    fetchedAt: lastSeenAt,
    type: "release",
    title,
    date: "2026-12-01",
    detail,
    url: "https://example.com/news",
    excerpt: title + " 原文摘录",
    brief: title + " 原始摘要",
  };
  return { ...base, archiveId, firstSeenAt: lastSeenAt, lastSeenAt, active: false };
}

function eventIndex(events: readonly ArchiveEvent[]): EventIndexEntry[] {
  return events.map(({ vendor, title, detail, brief, lastSeenAt }) => ({ vendor, title, detail, brief, lastSeenAt }));
}

function makeStore(seed: Seed = {}) {
  const aliasRows = [...(seed.aliases ?? [])];
  let eventIndexCalls = 0;
  const store: ProfileStore = {
    prices: () => [...(seed.prices ?? [])],
    ranks: () => [...(seed.ranks ?? [])],
    historyChoices: () => [...(seed.choices ?? [])],
    modelAliases: () => [...aliasRows],
    addModelAlias: (profileId, alias) => {
      if (!aliasRows.some((item) => item.profileId === profileId && item.alias.toLocaleLowerCase() === alias.toLocaleLowerCase())) aliasRows.push({ profileId, alias });
    },
    removeModelAlias: (profileId, alias) => {
      const index = aliasRows.findIndex((item) => item.profileId === profileId && item.alias === alias);
      if (index >= 0) aliasRows.splice(index, 1);
    },
    eventIndex: () => {
      eventIndexCalls += 1;
      return seed.eventIndex ?? eventIndex(seed.events ?? []);
    },
    eventLibrary: ({ names = [], limit = 500, offset = 0 }) => {
      const matches = (seed.events ?? []).filter((event) => names.some((name) => watchHits(name, [event.vendor, event.title, event.detail, event.brief].join(" "))));
      return { items: matches.slice(offset, offset + limit), total: matches.length, limit, offset, vendors: [] };
    },
  };
  return { store, aliasRows, eventIndexCalls: () => eventIndexCalls };
}

function appFor(store: ProfileStore): Hono {
  const app = new Hono();
  app.onError((error, c) => error instanceof HttpError
    ? c.json({ error: { code: error.code, message: error.message } }, error.status)
    : c.json({ error: { message: error instanceof Error ? error.message : "error" } }, 500));
  mountModels(app, store);
  return app;
}

async function body<T>(response: Response): Promise<T> {
  return await response.json() as T;
}

async function modelId(app: Hono, name: string): Promise<string> {
  const result = await body<{ models: Array<{ id: string; name: string }> }>(await app.request("/api/ledger/models"));
  const model = result.models.find((item) => item.name === name);
  if (!model) throw new Error("test model missing: " + name);
  return model.id;
}

describe("统一模型档案", () => {
  it("用规范化厂商与名称生成确定 ID，同时保留官方价格原文", async () => {
    const firstPrice = price("GPT-4o");
    const first = appFor(makeStore({ prices: [firstPrice] }).store);
    const second = appFor(makeStore({ prices: [price("  gPt-4o  ", "  openai  ")] }).store);
    const firstId = await modelId(first, "GPT-4o");
    const secondId = await modelId(second, "gPt-4o");
    expect(firstId).toBe(secondId);
    const detail = await body<{ prices: PriceView[] }>(await first.request("/api/ledger/models/" + firstId));
    expect(detail.prices).toEqual([firstPrice]);
  });

  it("把唯一同名榜单行归入 API 模型，并且价格条件与榜单字段各自原样保留", async () => {
    const apiPrice = price("Claude 3.5 Sonnet", "Anthropic");
    const apiRank = rank("Claude 3.5 Sonnet", "Anthropic", "LMArena");
    apiRank.rank = 4;
    apiRank.score = "987";
    const app = appFor(makeStore({ prices: [apiPrice], ranks: [apiRank] }).store);
    const id = await modelId(app, "Claude 3.5 Sonnet");
    const detail = await body<{ model: { vendor: string; priceCount: number; rankCount: number }; prices: PriceView[]; ranks: RankView[] }>(await app.request("/api/ledger/models/" + id));
    expect(detail.model).toMatchObject({ vendor: "Anthropic", priceCount: 1, rankCount: 1 });
    expect(detail.prices).toEqual([apiPrice]);
    expect(detail.ranks).toEqual([apiRank]);
  });

  it("不合并不同版本；跨厂商同名榜单按明确组织归档", async () => {
    const app = appFor(makeStore({
      prices: [price("GPT-4o", "OpenAI"), price("GPT-4.1", "OpenAI"), price("Twin Model", "Vendor A"), price("Twin Model", "Vendor B")],
      ranks: [rank("GPT-4o"), rank("GPT-4.1"), rank("Twin Model", "Vendor A", "Arena A")],
    }).store);
    const models = await body<{ models: Array<{ id: string; name: string; vendor: string; rankCount: number }> }>(await app.request("/api/ledger/models"));
    expect(models.models.filter((item) => item.name.startsWith("GPT-"))).toHaveLength(2);
    expect(models.models.find((item) => item.name === "GPT-4o")?.rankCount).toBe(1);
    expect(models.models.find((item) => item.name === "GPT-4.1")?.rankCount).toBe(1);
    const twin = models.models.filter((item) => item.name === "Twin Model");
    expect(twin).toHaveLength(2);
    expect(twin.filter((item) => item.rankCount === 1).map((item) => item.vendor)).toEqual(["Vendor A"]);
  });

  it("跨厂商同名但榜单未注明组织时保持独立", async () => {
    const app = appFor(makeStore({ prices: [price("Twin Model", "Vendor A"), price("Twin Model", "Vendor B")], ranks: [rank("Twin Model", "", "Arena A")] }).store);
    const result = await body<{ models: Array<{ vendor: string; rankCount: number }> }>(await app.request("/api/ledger/models"));
    expect(result.models).toHaveLength(3);
    expect(result.models.find((model) => model.rankCount === 1)?.vendor).toBe("Arena A");
  });

  it("保留只有历史记录的已下架模型，忽略套餐，并读取超过 40 条归档事件", async () => {
    const choices: ModelHistoryChoice[] = [
      { sourceId: "P05", column: "price", vendor: "Anthropic", sourceLabel: "Anthropic API", name: "Claude 3.5 Sonnet", kind: "api" },
      { sourceId: "P05", column: "price", vendor: "Anthropic", sourceLabel: "Anthropic Plans", name: "Plus", kind: "plan" },
      { sourceId: "R01", column: "rank", vendor: "Arena", sourceLabel: "Model Arena", name: "Claude 3.5 Sonnet", kind: "model" },
    ];
    const events = Array.from({ length: 45 }, (_, index) => archiveEvent(index + 1, "Claude 3.5 Sonnet release " + (index + 1)));
    const app = appFor(makeStore({ choices, events }).store);
    const list = await body<{ models: Array<{ id: string; name: string; eventCount: number }> }>(await app.request("/api/ledger/models"));
    expect(list.models).toHaveLength(1);
    expect(list.models[0]).toMatchObject({ name: "Claude 3.5 Sonnet", eventCount: 45 });
    const detail = await body<{ events: ArchiveEvent[]; history: Array<{ sourceId: string; name: string; column: string; sourceLabel: string }> }>(await app.request("/api/ledger/models/" + list.models[0].id));
    expect(detail.events).toHaveLength(45);
    expect(detail.history).toEqual(expect.arrayContaining([
      { sourceId: "P05", name: "Claude 3.5 Sonnet", column: "price", sourceLabel: "Anthropic API" },
      { sourceId: "R01", name: "Claude 3.5 Sonnet", column: "rank", sourceLabel: "Model Arena" },
    ]));
  });

  it("一次批量事件索引统计列表，并以边界匹配区分 model-1 与 model-10", async () => {
    const events = [
      archiveEvent(1, "New model-1 release"),
      archiveEvent(2, "New model-10 release"),
    ];
    const seeded = makeStore({
      prices: [price("model-1"), price("model-10")],
      events,
    });
    const app = appFor(seeded.store);
    const list = await body<{ models: Array<{ name: string; eventCount: number }> }>(await app.request("/api/ledger/models"));
    expect(seeded.eventIndexCalls()).toBe(1);
    expect(list.models.find((item) => item.name === "model-1")?.eventCount).toBe(1);
    expect(list.models.find((item) => item.name === "model-10")?.eventCount).toBe(1);
  });

  it("添加和删除别名，拒绝冲突、过短、通用词及跨版本别名", async () => {
    const seeded = makeStore({ prices: [price("GPT-4o"), price("GPT-5"), price("Claude 3.5 Sonnet", "Anthropic")] });
    const app = appFor(seeded.store);
    const gpt4o = await modelId(app, "GPT-4o");
    const gpt5 = await modelId(app, "GPT-5");
    const claude = await modelId(app, "Claude 3.5 Sonnet");
    const post = (id: string, alias: unknown) => app.request("/api/ledger/models/" + id + "/aliases", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ alias }),
    });
    expect((await post(gpt4o, "GPT 4o")).status).toBe(200);
    expect((await post(gpt5, "GPT 4o")).status).toBe(409);
    expect((await post(gpt4o, "x")).status).toBe(400);
    expect((await post(gpt4o, "Plus")).status).toBe(400);
    expect((await post(gpt4o, "GPT-5")).status).toBe(409);
    expect((await post(gpt4o, "GPT")).status).toBe(400);
    expect((await app.request("/api/ledger/models/" + claude + "/aliases", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify([]),
    })).status).toBe(400);
    expect(seeded.aliasRows).toEqual([{ profileId: gpt4o, alias: "GPT 4o" }]);
    const detail = await body<{ aliases: string[] }>(await app.request("/api/ledger/models/" + gpt4o));
    expect(detail.aliases).toEqual(["GPT 4o"]);
    expect((await app.request("/api/ledger/models/" + gpt4o + "/aliases/GPT%204o", { method: "DELETE" })).status).toBe(200);
    expect(seeded.aliasRows).toEqual([]);
  });

  it("用模型别名关联另一种榜单拼写与事件，且查询支持名称和厂商筛选", async () => {
    const seeded = makeStore({
      prices: [price("GPT-4o")],
      ranks: [rank("GPT 4o")],
      events: [archiveEvent(1, "OpenAI GPT 4o release")],
    });
    const app = appFor(seeded.store);
    const id = await modelId(app, "GPT-4o");
    const added = await app.request("/api/ledger/models/" + id + "/aliases", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ alias: "GPT 4o" }),
    });
    expect(added.status).toBe(200);
    const detail = await body<{ model: { rankCount: number; eventCount: number }; ranks: RankView[]; events: ArchiveEvent[] }>(await app.request("/api/ledger/models/" + id));
    expect(detail.model).toMatchObject({ rankCount: 1, eventCount: 1 });
    expect(detail.ranks).toHaveLength(1);
    expect(detail.events).toHaveLength(1);
    expect((await app.request("/api/ledger/models?q=GPT%204o&vendor=OpenAI")).status).toBe(200);
    const filtered = await body<{ models: Array<{ id: string }> }>(await app.request("/api/ledger/models?vendor=Anthropic"));
    expect(filtered.models).toEqual([]);
  });

  it("允许具体版本短名 o1 作为别名", async () => {
    const app = appFor(makeStore({ prices: [price("OpenAI o1")], ranks: [rank("o1")] }).store);
    const id = await modelId(app, "OpenAI o1");
    const added = await app.request("/api/ledger/models/" + id + "/aliases", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ alias: "o1" }),
    });
    expect(added.status).toBe(200);
    const detail = await body<{ model: { rankCount: number }; aliases: string[] }>(await app.request("/api/ledger/models/" + id));
    expect(detail.model.rankCount).toBe(1);
    expect(detail.aliases).toEqual(["o1"]);
  });

  it("坏参数返回 400，未知档案和不存在的别名返回 404", async () => {
    const app = appFor(makeStore({ prices: [price("GPT-4o")] }).store);
    const id = await modelId(app, "GPT-4o");
    expect((await app.request("/api/ledger/models?q=" + "x".repeat(201))).status).toBe(400);
    expect((await app.request("/api/ledger/models/not-a-profile")).status).toBe(404);
    expect((await app.request("/api/ledger/models/" + id + "/aliases/Unknown%20Alias", { method: "DELETE" })).status).toBe(404);
    expect((await app.request("/api/ledger/models/no-model/aliases", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ alias: "some alias" }),
    })).status).toBe(404);
  });
});
