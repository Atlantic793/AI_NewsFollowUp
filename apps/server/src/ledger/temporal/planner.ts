import { shanghaiDate, type TemporalClarification, type TemporalEntity, type TemporalPlan, type TemporalTopic } from "@followup/core";
import { bad } from "../../http-error.js";
import { eventMentions } from "../event-store.js";
import { validDigestDay } from "../digests.js";
import { dayStart, shiftDay } from "./time.js";

const TOPICS: Record<TemporalTopic, { label: string; terms: string[] }> = {
  price: { label: "价格变化", terms: ["价格", "定价", "报价", "降价", "涨价", "费用", "price", "pricing", "cost", "input", "output", "token"] },
  limits: { label: "调用限制与适用条件", terms: ["限制", "额度", "上限", "并发", "速率", "请求", "限流", "limit", "quota", "request", "rpm", "tpm", "context", "上下文"] },
  updates: { label: "发布与功能更新", terms: ["发布", "功能", "更新", "支持", "公告", "release", "launch", "update", "support", "available"] },
};

function field(body: Record<string, unknown>, name: string, max: number): string {
  const value = body[name];
  if (value === undefined || value === "") return "";
  if (typeof value !== "string" || value.length > max) throw bad(400, "QUERY_INVALID", `${name} 参数无效。`);
  return value.trim();
}

export function planQuestion(body: Record<string, unknown>, entities: TemporalEntity[], now: Date): TemporalPlan | TemporalClarification {
  const query = field(body, "query", 800);
  if (!query) throw bad(400, "QUERY_REQUIRED", "请填写要查询的历史问题。");
  const modelId = field(body, "modelId", 64);
  const matches = modelId ? entities.filter((model) => model.id === modelId) : entities.filter((model) => [model.name, ...model.aliases].some((name) => eventMentions(name, query)));
  if (modelId && !matches.length) throw bad(404, "MODEL_NOT_FOUND", "没有这个模型档案，请重新选择。");
  if (matches.length !== 1) return { status: "needs_clarification", message: matches.length ? "问题对应多个模型，请选择厂商与具体版本。" : "请先选择要查询的模型。", candidates: matches.length ? matches : entities };
  const today = shanghaiDate(now);
  const dates = queryDates(query, today.slice(0, 4));
  const single = dates.length === 1 && !/最近|过去|变化|对比|比较|期间|以来|两周/u.test(query);
  let from = dates[0] || shiftDay(today, -13), to = dates[1] || (single ? dates[0] : today);
  const recent = query.match(/(?:最近|过去|近)\s*(\d+)\s*天/u);
  if (recent) {
    const days = Number(recent[1]);
    if (days < 1 || days > 366) throw bad(400, "DATE_INVALID", "查询范围需在 1—366 天内。");
    from = shiftDay(today, 1 - days); to = today;
  }
  if (/最近两周|近两周|过去两周/u.test(query)) { from = shiftDay(today, -13); to = today; }
  if (/上周/u.test(query) && dates.length === 0 && !field(body, "from", 10)) {
    const weekday = new Date(dayStart(today) + 8 * 3_600_000).getUTCDay() || 7;
    to = shiftDay(today, -weekday); from = shiftDay(to, -6);
  }
  from = field(body, "from", 10) || from;
  to = field(body, "to", 10) || to;
  const stateAt = field(body, "stateAt", 10) || to;
  if (![from, to, stateAt].every(validDigestDay) || from > to || dayStart(to) - dayStart(from) > 365 * 86_400_000) throw bad(400, "DATE_INVALID", "请选择有效且顺序正确的日期，区间最多 366 天。");
  if (stateAt < from || stateAt > to) throw bad(400, "DATE_INVALID", "状态日期应在查询区间内。");
  const timeBasis = field(body, "timeBasis", 20) || (/按.{0,8}发布日期/u.test(query) ? "published" : "observed");
  if (timeBasis !== "observed" && timeBasis !== "valid" && timeBasis !== "published") throw bad(400, "TIME_BASIS_INVALID", "请选择观测时间、公告发布日期或原文生效时间。");
  if (body.knowledgeMode !== undefined && body.knowledgeMode !== "retrospective") throw bad(400, "MODE_UNSUPPORTED", "当前支持用现有资料回看历史，尚未开放当时已知模式。");
  const topics = (Object.keys(TOPICS) as TemporalTopic[]).filter((id) => TOPICS[id].terms.some((term) => query.toLowerCase().includes(term)));
  if (/输入价|输出价|命中价|美元|多少钱/u.test(query) && !topics.includes("price")) topics.unshift("price");
  // 长短上下文可能只是计价条件，不能因此额外要求回答整个模型的调用限制。
  if (topics.includes("limits") && !/限制|额度|上限|并发|速率|请求|限流|调用要求|地域条件|rpm|tpm|limit|quota/iu.test(query)) topics.splice(topics.indexOf("limits"), 1);
  if (!topics.length) topics.push("updates");
  const metric = /缓存|cache/iu.test(query) ? "cache" : /输入|input/iu.test(query) && !/输出|output/iu.test(query) ? "input" : /输出|output/iu.test(query) && !/输入|input/iu.test(query) ? "output" : "all";
  const changes = /变化|降幅|下降|上涨|变动|调整前|调整后|比较|对比/u.test(query) && !/再核对|再查询/u.test(query);
  return { query, entity: matches[0], from, to, stateAt, timeBasis, intent: timeBasis === "published" ? "events" : from === to ? "state" : topics.length === 1 && topics[0] === "updates" ? "events" : changes ? "changes" : "state", topics: topics.map((id) => ({ id, ...TOPICS[id] })), metric, plannedAt: now.toISOString(), timezone: "Asia/Shanghai" };
}

function queryDates(query: string, year: string): string[] {
  const found: Array<{ at: number; day: string }> = [];
  const months = query.match(/(\d{4})年\s*(\d{1,2})月\s*[—–~～至到-]\s*(?:(\d{4})年)?\s*(\d{1,2})月/u);
  if (months) {
    const y = months[3] || months[1], m = Number(months[4]);
    if (m < 1 || m > 12 || Number(months[2]) < 1 || Number(months[2]) > 12) throw bad(400, "DATE_INVALID", "问题中有无效月份。");
    return [`${months[1]}-${months[2].padStart(2, "0")}-01`, `${y}-${String(m).padStart(2, "0")}-${new Date(Date.UTC(Number(y), m, 0)).getUTCDate()}`];
  }
  for (const m of query.matchAll(/\b\d{4}-\d{2}-\d{2}\b/gu)) found.push({ at: m.index, day: m[0] });
  for (const m of query.matchAll(/(?:(\d{4})年\s*)?(\d{1,2})月\s*(\d{1,2})(?:日|号)?(?:\s*[—–~～至到-]\s*(?:(\d{1,2})月)?\s*(\d{1,2})(?:日|号)?)?/gu)) {
    found.push({ at: m.index, day: `${m[1] || year}-${m[2].padStart(2, "0")}-${m[3].padStart(2, "0")}` });
    if (m[5]) found.push({ at: m.index + 1, day: `${m[1] || year}-${(m[4] || m[2]).padStart(2, "0")}-${m[5].padStart(2, "0")}` });
  }
  const dates = found.sort((a, b) => a.at - b.at).map((x) => x.day);
  if (dates.some((day) => !validDigestDay(day))) throw bad(400, "DATE_INVALID", "问题中有无效日期，请修改后重试。");
  return [...new Set(dates)];
}
