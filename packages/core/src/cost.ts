import type { PriceRow } from "./rows.js";

export interface CostPrice extends PriceRow {
  id: number;
  sourceId: string;
  vendor: string;
  page: string;
  fetchedAt: string;
}

export type ApiMetric = "input" | "output" | "cached" | "other";

/** 只识别可按 token 用量计算的报价；缓存写入、存储和工具费单独保留。 */
export function apiMetric(row: Pick<PriceRow, "kind" | "unit" | "metric">): ApiMetric {
  if (row.kind !== "api" || row.unit !== "每百万 token") return "other";
  if (/写入|存储|write|storage/i.test(row.metric)) return "other";
  if (/未命中|cache miss|uncached/i.test(row.metric)) return "input";
  if (/缓存|命中|cache|cached/i.test(row.metric)) return "cached";
  if (/输出|output|completion/i.test(row.metric)) return "output";
  return /输入|input|prompt/i.test(row.metric) ? "input" : "other";
}

function validNumber(value: number, max = 1e12): boolean {
  return Number.isFinite(value) && value >= 0 && value <= max;
}

function cny(value: number, row: Pick<PriceRow, "amount" | "currency">, exchangeRate: number): number {
  if (row.amount === null || !validNumber(row.amount)) throw new Error("这项报价没有可计算的金额。");
  if (row.amount === 0) return 0;
  if (row.currency !== "USD" && row.currency !== "CNY") throw new Error("这项报价没有可计算的币种。");
  return value * (row.currency === "USD" ? exchangeRate : 1);
}

export interface ApiUsage { inputTokens: number; outputTokens: number; cachedTokens: number }
export interface CostLine { role: Exclude<ApiMetric, "other">; tokens: number; originalCost: number; cnyCost: number; price: CostPrice }
export interface ApiEstimate { totalCny: number; lines: CostLine[]; exchangeRate: number }

export function estimateApiCost(prices: Partial<Record<Exclude<ApiMetric, "other">, CostPrice>>, usage: ApiUsage, exchangeRate: number): ApiEstimate {
  if (!Object.values(usage).every((value) => validNumber(value))) throw new Error("用量须为 0 到一万亿之间的有限数字。");
  if (usage.cachedTokens > usage.inputTokens) throw new Error("缓存命中量不能超过总输入量。");
  if (!Number.isFinite(exchangeRate) || exchangeRate <= 0 || exchangeRate > 100) throw new Error("美元换算汇率须大于 0 且不超过 100。");
  const quantities = { input: usage.inputTokens - usage.cachedTokens, output: usage.outputTokens, cached: usage.cachedTokens };
  const lines: CostLine[] = [];
  for (const role of ["input", "cached", "output"] as const) {
    const tokens = quantities[role];
    if (tokens === 0) continue;
    const row = prices[role];
    if (!row || apiMetric(row) !== role) throw new Error(`请选择有效的${{ input: "普通输入", cached: "缓存读取", output: "输出" }[role]}报价。`);
    const first = lines[0]?.price;
    if (first && (first.sourceId !== row.sourceId || first.product !== row.product || first.tier !== row.tier)) throw new Error("输入、输出与缓存报价须来自同一来源、模型和档位。");
    const originalCost = tokens / 1_000_000 * (row.amount ?? 0);
    lines.push({ role, tokens, originalCost, cnyCost: cny(originalCost, row, exchangeRate), price: row });
  }
  return { totalCny: lines.reduce((sum, line) => sum + line.cnyCost, 0), lines, exchangeRate };
}

export function planMonthlyCost(row: Pick<PriceRow, "kind" | "unit" | "amount" | "currency" | "condition">, exchangeRate: number): { monthlyCny: number; upfrontCny: number; annual: boolean } | null {
  if (row.kind !== "plan" || row.amount === null || !validNumber(row.amount) || !Number.isFinite(exchangeRate) || exchangeRate <= 0 || exchangeRate > 100) return null;
  const yearly = row.unit === "每年";
  if (!yearly && !["每月", "每席位每月", "每人每月"].includes(row.unit)) return null;
  try {
    const quotedCny = cny(row.amount, row, exchangeRate);
    const annual = yearly || /按年|年付|billed annually|annual billing/i.test(row.condition);
    const monthlyCny = yearly ? quotedCny / 12 : quotedCny;
    return { monthlyCny, upfrontCny: annual ? monthlyCny * 12 : monthlyCny, annual };
  } catch { return null; }
}

export interface Subscription {
  id: string;
  name: string;
  monthlyCny: number;
  quantity: number;
  daysUsed: number;
  purpose: string;
  reference?: { page: string; fetchedAt: string; price: string; condition: string; annual: boolean; upfrontCny: number };
}

export function auditSubscriptions(items: readonly Subscription[], budget: number) {
  if (!validNumber(budget)) throw new Error("月预算须为非负数。");
  for (const item of items) {
    if (!item.name.trim() || !validNumber(item.monthlyCny) || !Number.isInteger(item.quantity) || item.quantity < 1 || item.quantity > 10_000 || !Number.isInteger(item.daysUsed) || item.daysUsed < 0 || item.daysUsed > 31) throw new Error("请填写订阅名称、有效月费、份数及 0 到 31 天的使用天数。");
  }
  const totalCny = items.reduce((sum, item) => sum + item.monthlyCny * item.quantity, 0);
  const lowUsage = items.filter((item) => item.monthlyCny > 0 && item.daysUsed <= 3).map((item) => item.id);
  const purposes = new Map<string, string[]>();
  for (const item of items) {
    const purpose = item.purpose.trim().toLocaleLowerCase();
    if (purpose) purposes.set(purpose, [...(purposes.get(purpose) ?? []), item.id]);
  }
  return { totalCny, yearlyCny: totalCny * 12, overBudgetCny: budget > 0 ? Math.max(0, totalCny - budget) : 0, lowUsage, overlapping: [...purposes.values()].filter((ids) => ids.length > 1), perDay: items.map((item) => ({ id: item.id, cny: item.daysUsed > 0 ? item.monthlyCny * item.quantity / item.daysUsed : null })) };
}
