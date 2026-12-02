import { sourceById, type CleanedSet, type EventRow, type PriceRow } from "@followup/core";
import type { LedgerStore } from "../../src/ledger/store.js";

/** 独立构造数据：模型、价格、限制和日期均不是厂商事实。 */
export function demoPrice(amount: number, name = "model-a", condition = "中国内地；非缓存；标准档"): CleanedSet {
  const row: PriceRow = { kind: "api", product: name, tier: "标准", metric: "输入", condition, price: `${amount.toFixed(2)}元`, amount, currency: "CNY", unit: "百万 token", quota: "", reset: "", excerpt: `${name} 标准档输入价格 ${amount.toFixed(2)} 元／百万 token；${condition}。`, brief: "" };
  return { column: "price", rows: [row], rejected: [] };
}
export function demoEvents(revised: boolean, notice = true): CleanedSet {
  const rows: EventRow[] = [{ type: "release", title: "model-a 调用限制", date: revised ? "2026-11-18" : "2026-11-08", detail: "model-a 调用限制说明", url: "https://openai.com/demo/model-a-limits", excerpt: revised ? "model-a 标准档调用限制：自2026年11月20日起，每分钟请求上限由100次调整为200次。" : "model-a 标准档调用限制：每分钟请求上限100次，适用于中国内地标准档。", brief: "" }];
  if (notice) rows.push({ type: "news", title: "model-a 输入价调整公告", date: "2026-11-10", detail: "model-a 价格调整生效安排", url: "https://openai.com/demo/model-a-price-notice", excerpt: "model-a 标准档输入价格自2026年11月15日起，由2.00元调整为1.50元／百万 token，币种人民币，非缓存计费口径不变。", brief: "" });
  return { column: "event", rows, rejected: [] };
}
export function seedTemporalDemo(store: LedgerStore): void {
  const price = sourceById("P01")!, event = sourceById("N02")!;
  store.replace(price, demoPrice(2), "2026-11-08T10:00:00+08:00");
  store.replace(event, demoEvents(false, false), "2026-11-08T10:00:00+08:00");
  store.replace(event, demoEvents(false), "2026-11-12T10:00:00+08:00");
  store.replace(price, demoPrice(1.5), "2026-11-15T10:00:00+08:00");
  store.replace(event, demoEvents(true), "2026-11-18T10:00:00+08:00");
  store.replace(price, demoPrice(1.5), "2026-11-22T10:00:00+08:00", true);
  store.replace(event, demoEvents(true), "2026-11-22T10:00:00+08:00", true);
}
