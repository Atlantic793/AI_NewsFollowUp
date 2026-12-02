import type { Hono } from "hono";
import { shanghaiDate, shanghaiStamp, sourceById } from "@followup/core";
import { bad } from "../http-error.js";
import type { AppDeps } from "../types.js";
import type { LedgerStore } from "./store.js";
import { EVENT_TYPES, type ArchiveEvent, type EventFilter } from "./event-store.js";
import type { ReviewStatus } from "./review-store.js";
import { dateRange, jsonBody, pagination, positiveId } from "./params.js";
import { readRawPreview } from "./raw.js";

const EXPORT_LIMIT = 5000;

export function mountResearch(app: Hono, store: LedgerStore, deps: AppDeps, isRunning: () => boolean): void {
  app.get("/api/ledger/reviews", (c) => {
    const status = c.req.query("status") ?? "pending";
    if (!["pending", "accepted", "ignored", "superseded", "all"].includes(status)) throw bad(400, "STATUS_INVALID", "核验状态无效。");
    const { limit, offset } = pagination(c.req.query());
    return c.json(store.reviews(status as ReviewStatus | "all", limit, offset));
  });
  app.get("/api/ledger/reviews/:id", (c) => {
    const item = store.review(positiveId(c.req.param("id")));
    if (!item) throw bad(404, "REVIEW_NOT_FOUND", "没有这条核验记录。");
    return c.json({ review: item.review, before: item.before, after: item.after, changes: item.changes, rawAvailable: item.rawAvailable });
  });
  app.get("/api/ledger/reviews/:id/raw", async (c) => {
    const item = store.review(positiveId(c.req.param("id")));
    if (!item) throw bad(404, "REVIEW_NOT_FOUND", "没有这条核验记录。");
    return c.text(await readRawPreview(deps.dataDir, item.rawPath), 200, { "x-content-type-options": "nosniff" });
  });
  app.post("/api/ledger/reviews/:id/resolve", async (c) => {
    const body = await jsonBody(c.req);
    if (body.action !== "accept" && body.action !== "ignore") throw bad(400, "ACTION_INVALID", "请选择确认采用或忽略这次候选。");
    if (isRunning()) throw bad(409, "JOB_BUSY", "采集尚未结束，请完成后再核验候选快照。");
    store.resolveReview(positiveId(c.req.param("id")), body.action, shanghaiStamp(deps.now()));
    return c.json({ ok: true });
  });

  app.get("/api/ledger/changes", (c) => {
    const { limit, offset } = pagination(c.req.query());
    return c.json(store.changesPage(limit, offset));
  });
  app.get("/api/ledger/changes/:id", (c) => {
    const item = store.changeDetail(positiveId(c.req.param("id")));
    if (!item) throw bad(404, "CHANGE_NOT_FOUND", "没有这条变化记录。");
    return c.json(item);
  });
  app.post("/api/ledger/changes/:id/review", async (c) => {
    const body = await jsonBody(c.req);
    if (body.status !== "confirmed" && body.status !== "ignored" && body.status !== "unreviewed") throw bad(400, "STATUS_INVALID", "请选择确认、忽略或待核验。");
    store.reviewChange(positiveId(c.req.param("id")), body.status);
    return c.json({ ok: true });
  });

  app.get("/api/ledger/event-library", (c) => c.json(store.eventLibrary(eventFilter(c.req.query()))));
  app.get("/api/ledger/event-library/export", (c) => {
    const query = c.req.query();
    const format = query.format ?? "json";
    if (!["csv", "json", "md"].includes(format)) throw bad(400, "FORMAT_INVALID", "导出格式支持 CSV、JSON 或 Markdown。");
    const filter = eventFilter(query);
    const result = store.eventLibrary({ ...filter, offset: 0, limit: EXPORT_LIMIT });
    if (result.total > EXPORT_LIMIT) throw bad(422, "EXPORT_TOO_LARGE", "匹配记录超过 5000 条，请缩小日期或厂商范围后导出。");
    const day = shanghaiDate(deps.now());
    const contents = format === "csv" ? exportCsv(result.items) : format === "md" ? exportMarkdown(result.items) : JSON.stringify({ exportedAt: deps.now().toISOString(), filters: { q: filter.q, vendor: filter.vendor, type: filter.type, from: filter.from, to: filter.to, sourceId: filter.sourceId }, total: result.total, items: result.items }, null, 2);
    const type = format === "csv" ? "text/csv" : format === "md" ? "text/markdown" : "application/json";
    return new Response(contents, { headers: { "content-type": type + "; charset=utf-8", "content-disposition": "attachment; filename=\"headline-events-" + day + "." + format + "\"", "x-content-type-options": "nosniff" } });
  });
  app.get("/api/ledger/event-library/:id", (c) => {
    const item = store.eventDetail(positiveId(c.req.param("id")));
    if (!item) throw bad(404, "EVENT_NOT_FOUND", "没有这条历史事件。");
    return c.json(item);
  });
}

function eventFilter(query: Record<string, string>): EventFilter {
  const q = (query.q ?? "").trim();
  const vendor = (query.vendor ?? "").trim();
  if (q.length > 200 || vendor.length > 100) throw bad(400, "QUERY_INVALID", "搜索词或厂商名称过长。");
  const type = query.type ?? "";
  if (type && !EVENT_TYPES.some((value) => value === type)) throw bad(400, "TYPE_INVALID", "请选择有效的事件类型。");
  const sourceId = query.sourceId ?? "";
  if (sourceId && sourceById(sourceId)?.column !== "event") throw bad(400, "SOURCE_INVALID", "请选择动态来源。");
  return { q, vendor, type, sourceId, ...dateRange(query.from, query.to), ...pagination(query) };
}

export function exportCsv(rows: ArchiveEvent[]): string {
  const cell = (value: string | number | boolean) => {
    let text = String(value);
    if (/^[\s]*[=+@-]|^[\t\r\n]/.test(text)) text = "'" + text;
    return '"' + text.replaceAll('"', '""') + '"';
  };
  const fields = ["编号", "厂商", "来源", "类型", "标题", "发布日期", "内容", "官网链接", "原文", "首次采集", "最后采集", "仍在当前列表"];
  const lines: Array<Array<string | number | boolean>> = [fields, ...rows.map((row) => [row.archiveId, row.vendor, row.sourceId, row.type, row.title, row.date, row.detail, row.url, row.excerpt, row.firstSeenAt, row.lastSeenAt, row.active])];
  return "\uFEFF" + lines.map((line) => line.map(cell).join(",")).join("\r\n");
}

export function exportMarkdown(rows: ArchiveEvent[]): string {
  const heading = (value: string) => value.replace(/[\r\n]/g, " ").replace(/[\\`*_{}[\]<>#]/g, "\\$&");
  const lines = ["# 历史事件库", "", "共 " + rows.length + " 条记录。发布日期与采集时间分别保留。", ""];
  for (const row of rows) {
    const longest = Math.max(2, ...[...row.excerpt.matchAll(/`+/g)].map((match) => match[0].length));
    const fence = "`".repeat(longest + 1);
    lines.push("## " + heading(row.title), "", "厂商：" + heading(row.vendor) + "；来源：" + row.sourceId + "；发布日期：" + row.date, "", "首次采集：" + row.firstSeenAt + "；最后采集：" + row.lastSeenAt + "；" + (row.active ? "仍在当前列表" : "已滚出当前列表"), "", "官网链接：" + heading(row.url), "", heading(row.detail), "", "原文：", fence, row.excerpt, fence, "");
  }
  return lines.join("\n");
}
