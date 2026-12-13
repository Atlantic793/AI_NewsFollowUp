import path from "node:path";
import { randomUUID } from "node:crypto";
import type { Hono } from "hono";
import { bodyLimit } from "hono/body-limit";
import { BLOCKED_PAGES, USD_TO_CNY, cnyAmount, cnyLabel, displayMoneyText, fallbackFor, introText, shanghaiDate, showIntro, shownText, sourceById, watchHits, type BriefHit, type ColumnKind } from "@followup/core";
import { bad } from "../http-error.js";
import type { AppDeps } from "../types.js";
import { llmBrief } from "./brief.js";
import { listDigests, readDigest, validDigestDay } from "./digests.js";
import { runLedger } from "./run.js";
import { LedgerStore, type DiffView, type EventView, type HotView, type PriceView, type RankView, type SourceView } from "./store.js";
import { priceValidity } from "./history.js";
import { mountInsights } from "./insights.js";
import { localRequestGuard } from "../request-guard.js";
import { mountResearch } from "./research.js";
import { readRawPreview } from "./raw.js";
import { mountModels } from "./models.js";
import { mountTemporal } from "./temporal/http.js";

interface RunState {
  id: string;
  state: "idle" | "running";
  done: number;
  total: number;
  current: string;
  error: string;
  startedAt: string;
  finishedAt: string;
  durationMs: number | null;
}

const COLUMNS = new Set<string>(["hot", "price", "rank", "event"]);
const HOT_IDS = { github: "H01", huggingface: "H02", kaggle: "H03" } as const;

function columnParam(value: string): ColumnKind {
  if (!COLUMNS.has(value)) throw bad(400, "COLUMN_INVALID", "没有这一栏。");
  return value as ColumnKind;
}

async function jsonObject(request: { json(): Promise<unknown> }): Promise<Record<string, unknown>> {
  const body = await request.json().catch(() => { throw bad(400, "BODY_INVALID", "请求内容必须是 JSON 对象。"); });
  if (!body || typeof body !== "object" || Array.isArray(body)) throw bad(400, "BODY_INVALID", "请求内容必须是 JSON 对象。");
  return body as Record<string, unknown>;
}

function enabledValue(value: unknown): boolean {
  if (typeof value !== "boolean") throw bad(400, "ENABLED_INVALID", "开关值必须是 true 或 false。");
  return value;
}

function validRowId(value: unknown): value is number {
  return typeof value === "number" && Number.isSafeInteger(value) && value > 0;
}

export function mountLedger(app: Hono, deps: AppDeps): LedgerStore {
  app.use("/api/ledger/*", localRequestGuard);
  app.use("/api/ledger/*", bodyLimit({ maxSize: 256 * 1024, onError: () => { throw bad(413, "BODY_TOO_LARGE", "请求内容过大，请减少选中条目后重试。"); } }));
  const store = new LedgerStore(path.join(deps.dataDir, "headline.sqlite"));
  const run: RunState = { id: "", state: "idle", done: 0, total: 0, current: "", error: "", startedAt: "", finishedAt: "", durationMs: null };
  const today = () => shanghaiDate(deps.now());
  mountInsights(app, store);
  mountResearch(app, store, deps, () => run.state === "running");
  mountModels(app, store);
  mountTemporal(app, store, deps);

  app.get("/api/ledger/home", (c) => {
    const day = today();
    const sources = store.sources();
    const enabled = (id: string) => sources.find((source) => source.id === id)?.enabled ?? false;
    const hot = store.hot().filter((row) => enabled(row.sourceId));
    const events = store.events();
    const days = Number(c.req.query("days") ?? "1");
    if (![1, 7, 30].includes(days)) throw bad(400, "DAYS_INVALID", "请选择今天、近 7 天或近 30 天。");
    const start = new Date(Date.parse(day) - (days - 1) * 86_400_000).toISOString().slice(0, 10);
    const candidates = store.prices(undefined, { home: true });
    const prices = candidates.filter((row) => {
      const { validFrom, validUntil } = priceValidity(row);
      return (!validFrom || validFrom <= day) && (!validUntil || validUntil >= day);
    });
    const sourceCoverage = sources.filter((source) => source.enabled).map(({ id, column, vendor, label, run, lastSuccessAt }) => {
      const lastDay = lastSuccessAt ? shanghaiDate(new Date(lastSuccessAt)) : "";
      return { id, column, vendor, label, lastDay, inRange: lastDay >= start && lastDay <= day, status: run?.status ?? null };
    });
    const highlights = store.highlightsOn(day, start);
    return c.json({
      day, days, start, sourceCoverage, covered: sourceCoverage.filter((s) => s.inRange).length, outsideValidity: candidates.length - prices.length,
      freshness: freshness(sources),
      highlights, latestChange: highlights.length ? null : store.lastChange(day),
      hotEnabled: { github: enabled(HOT_IDS.github), huggingface: enabled(HOT_IDS.huggingface), kaggle: enabled(HOT_IDS.kaggle) },
      hot: firstPer(hot, (row) => row.sourceId, 3).map(presentHot),
      usdToCny: USD_TO_CNY,
      prices: pickHomePrices(prices).map(presentPrice),
      priceRows: store.priceCount(),
      ranks: firstPer(store.ranks(), (row) => row.sourceId, 1),
      events: events.filter((row) => row.type !== "status").sort((left, right) => right.date.localeCompare(left.date)).slice(0, 6).map(presentEvent),
      outages: events.filter((row) => row.type === "status" && !row.detail.startsWith("正常")).length,
      changes: { hot: store.changesOn(day, "hot"), price: store.changesOn(day, "price"), rank: store.changesOn(day, "rank"), event: store.changesOn(day, "event") },
      baselines: { hot: store.okRuns("hot") <= 1, price: store.okRuns("price") <= 1, rank: store.okRuns("rank") <= 1, event: store.okRuns("event") <= 1 },
    });
  });

  app.get("/api/ledger/prices/:id", (c) => {
    const id = Number(c.req.param("id"));
    if (!Number.isSafeInteger(id) || id < 1) throw bad(400, "PRICE_INVALID", "报价编号须为正整数。");
    const row = store.prices(undefined, { id })[0];
    if (!row) throw bad(404, "PRICE_NOT_FOUND", "这条报价已更新，请刷新列表重新选择。");
    return c.json(presentPrice(row));
  });

  app.get("/api/ledger/column/:kind", (c) => {
    const column = columnParam(c.req.param("kind"));
    const day = c.req.query("day") || today();
    if (!validDigestDay(day)) throw bad(400, "DATE_INVALID", "请选择有效日期。");
    const prices = column === "price" && c.req.query("view") === "summary" ? store.prices(undefined, { summary: true }) : null;
    const rows = prices ?? rowsFor(store, column);
    return c.json({
      kind: column,
      day,
      changes: store.changesOn(day, column),
      diffs: store.diffsOn(day, column),
      watches: store.watches(),
      push: store.setting(`push_${column}`, column === "hot"),
      baseline: store.okRuns(column) <= 1,
      usdToCny: USD_TO_CNY,
      blocked: BLOCKED_PAGES.filter((page) => page.column === column),
      sources: store.sources().filter((source) => source.column === column).map((source) => annotate(rows, source)),
      rows: prices ? prices.map(priceSummary) : presentColumn(column, rows),
    });
  });

  app.post("/api/ledger/column/:kind/brief", async (c) => {
    const column = columnParam(c.req.param("kind"));
    const body = await jsonObject(c.req);
    const query = typeof body.query === "string" ? body.query.trim() : "";
    if (!query) throw bad(400, "QUERY_INVALID", "先写要概括的词。");
    if (body.rowId !== undefined && !validRowId(body.rowId)) throw bad(400, "ROW_INVALID", "行号必须是正整数。");
    if (body.rowIds !== undefined && (!Array.isArray(body.rowIds) || body.rowIds.length === 0 || !body.rowIds.every(validRowId))) throw bad(400, "ROW_INVALID", "行号必须是正整数列表。");
    if (body.rowId !== undefined && body.rowIds !== undefined) throw bad(400, "ROW_INVALID", "请指定一组行号。");
    const rowIds = Array.isArray(body.rowIds) ? [...new Set(body.rowIds as number[])] : validRowId(body.rowId) ? [body.rowId] : undefined;
    const rows = rowsFor(store, column);
    const hits = briefHits(rows, query, rowIds);
    if (rowIds && hits.length !== rowIds.length) throw bad(404, "ROW_NOT_FOUND", "选中的数据已更新，请刷新后重选。");
    const brief = await llmBrief(deps, query, hits);
    return c.json({ ...brief, hits: hits.length });
  });

  app.post("/api/ledger/column/:kind/push", async (c) => {
    const column = columnParam(c.req.param("kind"));
    const body = await jsonObject(c.req);
    store.setSetting(`push_${column}`, enabledValue(body.enabled));
    return c.json({ ok: true });
  });

  app.get("/api/ledger/sources", (c) => c.json({ sources: store.sources(), run }));
  app.get("/api/ledger/run/status", (c) => c.json({ run }));

  app.get("/api/ledger/digests", async (c) => c.json({ digests: await listDigests(deps.dataDir) }));
  app.get("/api/ledger/digests/:day", async (c) => {
    const day = c.req.param("day");
    if (!validDigestDay(day)) throw bad(400, "DAY_INVALID", "请选择有效的简报日期。");
    const text = await readDigest(deps.dataDir, day).catch((error: NodeJS.ErrnoException) => {
      if (error.code === "ENOENT") throw bad(404, "DIGEST_NOT_FOUND", "这一天还没有生成简报。");
      throw error;
    });
    if (c.req.query("download") === "1") return c.text(text, 200, { "content-type": "text/markdown; charset=utf-8", "content-disposition": `attachment; filename="headline-chaser-${day}.md"` });
    return c.json({ day, text });
  });

  app.post("/api/ledger/sources/:id", async (c) => {
    const id = c.req.param("id");
    if (!sourceById(id)) throw bad(404, "SOURCE_NOT_FOUND", "没有这个来源。");
    const body = await jsonObject(c.req);
    store.setEnabled(id, enabledValue(body.enabled));
    return c.json({ ok: true });
  });

  app.get("/api/ledger/sources/:id/rejects", (c) => {
    const id = c.req.param("id");
    if (!sourceById(id)) throw bad(404, "SOURCE_NOT_FOUND", "没有这个来源。");
    return c.json({ rejects: store.rejects(id) });
  });

  app.get("/api/ledger/sources/:id/raw", async (c) => {
    const id = c.req.param("id");
    const source = store.sources().find((item) => item.id === id);
    if (!source) throw bad(404, "SOURCE_NOT_FOUND", "没有这个来源。");
    const file = source.run?.rawPath ?? "";
    return c.text(await readRawPreview(deps.dataDir, file), 200, { "content-type": "text/plain; charset=utf-8", "x-content-type-options": "nosniff" });
  });

  app.post("/api/ledger/run", async (c) => {
    const body = await jsonObject(c.req);
    if (body.ids !== undefined && !Array.isArray(body.ids)) throw bad(400, "SOURCE_INVALID", "来源必须是编号列表。");
    if (body.retryNetworkOnly !== undefined && typeof body.retryNetworkOnly !== "boolean") throw bad(400, "RETRY_INVALID", "重试选项必须是布尔值。");
    if (body.retryNetworkOnly && body.ids !== undefined) throw bad(400, "RETRY_INVALID", "网络重试不能同时指定来源。");
    if (Array.isArray(body.ids) && body.ids.some((id) => typeof id !== "string" || !sourceById(id))) throw bad(400, "SOURCE_INVALID", "来源编号无效。");
    const ids = body.retryNetworkOnly ? store.sources().filter((source) => source.enabled && source.retryable).map((source) => source.id) : Array.isArray(body.ids) ? [...new Set(body.ids as string[])] : null;
    if (ids && ids.length === 0) throw bad(400, "SOURCE_NOT_FOUND", body.retryNetworkOnly ? "没有可重试的网络失败来源。" : "没有选中来源。");
    // 请求体读取完成后，检查与占用之间不能出现 await。
    if (run.state === "running") throw bad(409, "JOB_BUSY", "这一轮还没结束。");
    const started = performance.now();
    Object.assign(run, { id: randomUUID(), state: "running", done: 0, total: ids?.length ?? store.sources().filter((source) => source.enabled).length, current: "", error: "", startedAt: deps.now().toISOString(), finishedAt: "", durationMs: null });
    void runLedger(deps, store, ids, (progress) => {
      Object.assign(run, progress);
    }).then(() => {
      run.state = "idle";
      run.finishedAt = deps.now().toISOString();
      run.durationMs = Math.round(performance.now() - started);
    }).catch((error: unknown) => {
      run.state = "idle";
      run.error = error instanceof Error ? error.message : "这一轮没有跑完。";
      run.finishedAt = deps.now().toISOString();
      run.durationMs = Math.round(performance.now() - started);
    });
    return c.json({ ok: true, run });
  });

  app.get("/api/ledger/watch", (c) => {
    const names = store.watches();
    const day = today();
    const prices = store.prices();
    const ranks = store.ranks();
    const events = store.events().filter((row) => row.type !== "status");
    const hot = store.hot();
    const diffs = store.diffs(500);
    return c.json({
      names,
      candidates: watchCandidates(prices, ranks, hot),
      hits: names.map((name) => ({
        name,
        noMatchReason: !watchHits(name, name) ? "名字过短或属于通用档位词，请从已有条目选择完整名称。" : !prices.some((row) => watchHits(name, priceWatchName(row))) && !ranks.some((row) => watchHits(name, rankWatchName(row))) && !events.some((row) => watchHits(name, row.title)) && !hot.some((row) => watchHits(name, row.title)) ? "当前已入库的条目中均未匹配到完整名称。请检查拼写和版本，并在采集页确认相关来源是否成功。" : "",
        prices: prices.filter((row) => watchHits(name, priceWatchName(row))).map(presentPrice),
        ranks: ranks.filter((row) => watchHits(name, rankWatchName(row))),
        hot: hot.filter((row) => watchHits(name, row.title)).map(presentHot),
        events: events.filter((row) => watchHits(name, row.title)).slice(0, 8).map(presentEvent),
        diffs: diffs.filter((diff) => diff.fetchedAt.startsWith(day) && (watchHits(name, `${diff.label} ${diff.rowKey}`) || watchHits(name, `${diff.vendor} ${diff.label}`) || ranks.some((row) => row.sourceId === diff.sourceId && row.model === diff.label && watchHits(name, rankWatchName(row))))).map(presentDiff),
      })),
    });
  });

  app.post("/api/ledger/watch", async (c) => {
    const body = await jsonObject(c.req);
    const name = typeof body.name === "string" ? body.name.trim() : "";
    if (!name) throw bad(400, "NAME_INVALID", "写上模型或套餐的名字。");
    store.addWatch(name, deps.now().toISOString());
    return c.json({ ok: true });
  });

  app.delete("/api/ledger/watch/:name", (c) => {
    store.removeWatch(c.req.param("name"));
    return c.json({ ok: true });
  });

  return store;
}

function homePriceScore(row: PriceView): number {
  let score = 0;
  if (row.metric === "输入") score += 5;
  if (row.tier === "标准") score += 3;
  if (/低谷|off-peak|限时|试用/i.test(row.condition)) score -= 6;
  if (/高峰/.test(row.condition)) score += 1;
  return score;
}

function freshness(sources: SourceView[]) {
  const active = sources.filter((source) => source.enabled);
  const times = active.map((source) => source.lastSuccessAt).filter(Boolean).sort((a, b) => Date.parse(a) - Date.parse(b));
  return { latestSuccessAt: times.at(-1) ?? "", oldestSuccessAt: times[0] ?? "", failed: active.filter((source) => source.run?.status === "failed").length, issues: active.filter((source) => source.run && source.run.status !== "ok").length, neverSucceeded: active.filter((source) => !source.lastSuccessAt).length, enabled: active.length };
}

function watchCandidates(prices: PriceView[], ranks: RankView[], hot: HotView[]) {
  const choices = new Map<string, { name: string; columns: string[] }>();
  for (const row of [...prices, ...ranks, ...hot]) {
    const name = "product" in row ? priceWatchName(row) : "model" in row ? rankWatchName(row) : row.title;
    if (!watchHits(name, name)) continue;
    const choice = choices.get(name) ?? { name, columns: [] };
    const column = "product" in row ? "价目表" : "model" in row ? "排名" : "热榜";
    if (!choice.columns.includes(column)) choice.columns.push(column);
    choices.set(name, choice);
  }
  return [...choices.values()].sort((a, b) => a.name.localeCompare(b.name));
}

function priceWatchName(row: PriceView) {
  return row.kind !== "plan" && watchHits(row.product, row.product) ? row.product : `${row.vendor} ${row.product}`;
}

function rankWatchName(row: RankView) {
  return watchHits(row.model, row.model) ? row.model : `${row.org || row.board} ${row.model}`;
}

/** 首页每家一条输入价。不拿未标价和低谷价当这家的标价。 */
function pickHomePrices(rows: readonly PriceView[]): PriceView[] {
  const ranked = rows
    .filter((row) => row.kind === "api" && row.price !== "未标价" && row.metric.startsWith("输入"))
    .sort((left, right) => homePriceScore(right) - homePriceScore(left));
  return firstPer(ranked, (row) => row.vendor, 1);
}

function briefHits(rows: PriceView[] | RankView[] | HotView[] | EventView[], query: string, rowIds?: readonly number[]): BriefHit[] {
  const needle = query.toLocaleLowerCase();
  const selected = rowIds ? new Set(rowIds) : null;
  const picked = selected ? rows.filter((row) => selected.has(row.id)) : rows.filter((row) => briefHaystack(row).toLocaleLowerCase().includes(needle)).slice(0, 12);
  return picked.map((row) => ({ sourceId: row.sourceId, title: briefTitle(row), excerpt: row.excerpt }));
}

function briefHaystack(row: PriceView | RankView | HotView | EventView): string {
  if ("product" in row) return `${row.product} ${row.metric} ${row.condition} ${row.tier}`;
  if ("model" in row) return `${row.model} ${row.org}`;
  if ("heat" in row) return `${row.title} ${row.summary}`;
  return `${row.title} ${row.detail}`;
}

function briefTitle(row: PriceView | RankView | HotView | EventView): string {
  if ("product" in row) return `${row.product} · ${row.metric}${row.condition ? ` · ${row.condition}` : ""}`;
  if ("model" in row) return row.model;
  return row.title;
}

function firstPer<Row>(rows: readonly Row[], group: (row: Row) => string, count: number): Row[] {
  const seen = new Map<string, number>();
  return rows.filter((row) => {
    const key = group(row);
    const used = seen.get(key) ?? 0;
    seen.set(key, used + 1);
    return used < count;
  });
}

function annotate(allRows: ReturnType<typeof rowsFor>, source: SourceView) {
  const rows = allRows.filter((row) => row.sourceId === source.id);
  const stale = Boolean(source.run && source.run.status !== "ok" && rows.length > 0);
  const fallback = rows.length === 0 ? fallbackFor(source.id, source.run?.error ?? "") : null;
  return {
    ...source,
    stale,
    staleReason: stale ? source.run?.error ?? "" : "",
    rowsFetchedAt: stale ? rows[0]?.fetchedAt ?? "" : "",
    fallbackId: fallback?.sourceId ?? "",
    fallbackNote: fallback?.note ?? "",
  };
}

function priceFields(row: PriceView) {
  return {
    price: cnyLabel(row.price, row.amount, row.currency),
    amount: row.price === "未标价" ? row.amount : cnyAmount(row.amount, row.currency),
    currency: row.price === "未标价" || row.currency === "" ? row.currency : "CNY" as const,
    condition: showIntro(row.condition),
    quota: showIntro(row.quota),
    reset: showIntro(row.reset),
    officialPrice: row.price,
    officialAmount: row.amount,
    officialCurrency: row.currency,
    officialCondition: row.condition,
    watchName: priceWatchName(row),
  };
}

function priceSummary(row: PriceView) {
  const { id, sourceId, kind, product, tier, metric, unit, fetchedAt } = row;
  return { id, sourceId, kind, product, tier, metric, unit, fetchedAt, ...priceFields(row) };
}

function presentPrice(row: PriceView) {
  const fields = priceFields(row);
  const terms = [fields.condition, fields.quota, fields.reset].filter((s) => s && s !== "说明见右侧原文");
  return {
    ...row, ...fields,
    brief: [row.product, row.metric, fields.price, row.unit, ...terms].filter(Boolean).join(" "),
    provenance: { extraction: row.provenance?.extraction ?? "unknown", modelFields: row.provenance?.modelFields ?? [], brief: "rule" as const },
  };
}

function readableChinese(text: string): string {
  const line = introText(text);
  if (!line) return "";
  const han = (line.match(/\p{Script=Han}/gu) ?? []).length;
  const latin = (line.match(/[A-Za-z]/g) ?? []).length;
  return han > 0 && latin <= han ? line : "";
}

function presentEvent(row: EventView) {
  const brief = readableChinese(row.brief);
  const detail = readableChinese(row.detail);
  const title = readableChinese(row.title);
  const sentence = shownText(brief || detail || title || "说明见右侧原文");
  const detailText = detail ? shownText(detail) : "";
  return { ...row, title: row.title, detail: detailText && !sentence.includes(detailText) ? detailText : "", brief: sentence };
}

function presentHeat(heat: string): string {
  const labeled = heat.replace(/\bKnowledge\b/g, "知识").replace(/\bSwag\b/g, "周边");
  return labeled.replace(/(\d[\d,]*)\s*Usd\b/gi, (full, amount: string) => {
    const value = Number(amount.replace(/,/g, ""));
    if (!Number.isFinite(value)) return full;
    return `约${cnyLabel(full, value, "USD")}`;
  });
}

function presentHot(row: HotView) {
  const brief = introText(row.brief);
  const usable = Boolean(brief) && !/-to-/.test(brief) && (brief.replace(/\b(lora|gguf|api|html|svg|cpu|gpu|bf16|fp8)\b/gi, " ").match(/[A-Za-z]{4,}/g) ?? []).length <= 2;
  const summary = usable ? brief : showIntro(row.summary);
  const shown = (summary.match(/[A-Za-z]{4,}/g) ?? []).length > 2 ? "说明见右侧原文" : summary;
  return { ...row, heat: presentHeat(row.heat), summary: shown, brief: usable ? brief : shown };
}

function presentColumn(column: ColumnKind, rows: PriceView[] | RankView[] | HotView[] | EventView[]) {
  switch (column) {
    case "price":
      return (rows as PriceView[]).map(presentPrice);
    case "event":
      return (rows as EventView[]).map(presentEvent);
    case "hot":
      return (rows as HotView[]).map(presentHot);
    case "rank":
      return (rows as RankView[]).map((row) => ({ ...row, watchName: rankWatchName(row) }));
    default: {
      const unreachable: never = column;
      return unreachable;
    }
  }
}

function presentDiff(diff: DiffView): DiffView {
  if (diff.field !== "价格") return diff;
  return { ...diff, oldValue: displayMoneyText(diff.oldValue), newValue: displayMoneyText(diff.newValue) };
}

function rowsFor(store: LedgerStore, column: ColumnKind): PriceView[] | RankView[] | HotView[] | EventView[] {
  switch (column) {
    case "hot":
      return store.hot();
    case "price":
      return store.prices();
    case "rank":
      return store.ranks();
    case "event":
      return store.events();
    default: {
      const unreachable: never = column;
      return unreachable;
    }
  }
}
