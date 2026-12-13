import type { Hono } from "hono";
import { estimateApiCost, groupEventCards, SOURCES, sourceById, USD_TO_CNY, type CostPrice } from "@followup/core";
import { bad } from "../http-error.js";
import { validDigestDay } from "./digests.js";
import { compareHistory, historyCatalog, historyTimeline } from "./history.js";
import type { LedgerStore } from "./store.js";
import { pagination } from "./params.js";

export function mountInsights(app: Hono, store: LedgerStore) {
  app.get("/api/ledger/cost/catalog", (c) => c.json({ prices: c.req.query("view") === "summary"
    ? store.prices(undefined, { summary: true }).map((row) => ({ ...row, excerpt: undefined, brief: undefined, vendor: undefined, page: undefined }))
    : store.prices(), usdToCny: USD_TO_CNY, sources: store.sources().filter((source) => source.column === "price") }));

  app.post("/api/ledger/cost/estimate", async (c) => {
    const body: unknown = await c.req.json().catch(() => { throw bad(400, "BODY_INVALID", "请求内容必须是 JSON 对象。"); });
    if (!body || typeof body !== "object" || Array.isArray(body)) throw bad(400, "BODY_INVALID", "请求内容必须是 JSON 对象。");
    const input = body as Record<string, unknown>;
    for (const key of ["inputTokens", "outputTokens", "cachedTokens", "exchangeRate"]) {
      if (typeof input[key] !== "number" || !Number.isFinite(input[key])) throw bad(400, "USAGE_INVALID", "用量与汇率须为有效数字。");
    }
    const prices: Partial<Record<"input" | "output" | "cached", CostPrice>> = {};
    for (const role of ["input", "output", "cached"] as const) {
      const id = input[`${role}Id`];
      if (id === undefined || id === null) continue;
      if (typeof id !== "number" || !Number.isSafeInteger(id) || id <= 0) throw bad(400, "PRICE_INVALID", "报价编号须为正整数。");
      const row = store.prices(undefined, { id })[0];
      if (!row) throw bad(404, "PRICE_NOT_FOUND", "所选报价已更新，请刷新价目后重新选择。");
      prices[role] = row;
    }
    try {
      return c.json(estimateApiCost(prices, { inputTokens: input.inputTokens as number, outputTokens: input.outputTokens as number, cachedTokens: input.cachedTokens as number }, input.exchangeRate as number));
    } catch (error) { throw bad(400, "ESTIMATE_INVALID", error instanceof Error ? error.message : "这些报价无法一起试算。"); }
  });

  app.get("/api/ledger/history/samples", (c) => {
    const sourceId = c.req.query("sourceId") ?? "";
    if (sourceById(sourceId)?.column !== "price") throw bad(400, "SOURCE_INVALID", "请选择价目来源。");
    return c.json({ samples: store.sampleDays(sourceId) });
  });

  app.get("/api/ledger/history/compare", (c) => {
    const { sourceId = "", name: input = "", from = "", to = "" } = c.req.query();
    const name = input.trim();
    if (sourceById(sourceId)?.column !== "price" || !name || name.length > 300) throw bad(400, "QUOTE_INVALID", "请选择价目来源与模型或套餐。");
    if (!validDigestDay(from) || !validDigestDay(to) || from >= to) throw bad(400, "DATE_INVALID", "请选择先后两个不同的有效日期。");
    return c.json(compareHistory(store, sourceId, name, from, to));
  });

  app.get("/api/ledger/history/catalog", (c) => c.json({ choices: historyCatalog(store, SOURCES) }));
  app.get("/api/ledger/history", (c) => {
    const source = sourceById(c.req.query("sourceId") ?? "");
    if (!source || (source.column !== "price" && source.column !== "rank")) throw bad(400, "SOURCE_INVALID", "请选择价目或榜单来源。");
    const name = c.req.query("name")?.trim() ?? "";
    if (!name || name.length > 300) throw bad(400, "NAME_INVALID", "请选择模型或套餐。");
    const from = c.req.query("from") ?? "";
    const to = c.req.query("to") ?? "";
    if ((from && !validDigestDay(from)) || (to && !validDigestDay(to)) || (from && to && from > to)) throw bad(400, "DATE_INVALID", "请选择有效且顺序正确的日期范围。");
    const { limit, offset } = pagination(c.req.query());
    return c.json(historyTimeline(store, source, name, from, to, limit, offset));
  });

  app.get("/api/ledger/event-cards", (c) => {
    const rows = store.events();
    return c.json({ cards: groupEventCards(rows), records: rows.length, sources: store.sources().filter((source) => source.column === "event") });
  });
}
