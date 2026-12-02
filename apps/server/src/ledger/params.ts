import { bad } from "../http-error.js";
import { validDigestDay } from "./digests.js";

export async function jsonBody(request: { json(): Promise<unknown> }): Promise<Record<string, unknown>> {
  const value: unknown = await request.json().catch(() => { throw bad(400, "BODY_INVALID", "请求内容必须是 JSON 对象。"); });
  if (!value || typeof value !== "object" || Array.isArray(value)) throw bad(400, "BODY_INVALID", "请求内容必须是 JSON 对象。");
  return value as Record<string, unknown>;
}

export function positiveId(value: string): number {
  const id = Number(value);
  if (!/^\d+$/.test(value) || !Number.isSafeInteger(id) || id < 1) throw bad(400, "ID_INVALID", "记录编号必须是正整数。");
  return id;
}

export function pagination(query: Record<string, string>, max = 200) {
  const limit = query.limit === undefined ? 30 : Number(query.limit);
  const offset = query.offset === undefined ? 0 : Number(query.offset);
  if ((query.limit !== undefined && !/^\d+$/.test(query.limit)) || !Number.isSafeInteger(limit) || limit < 1 || limit > max || (query.offset !== undefined && !/^\d+$/.test(query.offset)) || !Number.isSafeInteger(offset) || offset < 0 || offset > 10_000_000) {
    throw bad(400, "PAGE_INVALID", "分页参数无效。");
  }
  return { limit, offset };
}

export function dateRange(from = "", to = "") {
  if ((from && !validDigestDay(from)) || (to && !validDigestDay(to)) || (from && to && from > to)) throw bad(400, "DATE_INVALID", "请选择有效且顺序正确的日期范围。");
  return { from, to };
}
