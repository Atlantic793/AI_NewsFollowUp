import { describe, expect, it } from "vitest";
import { apiMetric, auditSubscriptions, estimateApiCost, planMonthlyCost, type CostPrice, type Subscription } from "../src/cost.js";

const price = (patch: Partial<CostPrice> = {}): CostPrice => ({ id: 1, sourceId: "P06", vendor: "DeepSeek", page: "https://example.com/pricing", fetchedAt: "2026-11-30T09:00:00+08:00", kind: "api", product: "model-x", tier: "标准", metric: "输入", condition: "中国大陆", price: "$2", amount: 2, currency: "USD", unit: "每百万 token", quota: "", reset: "", excerpt: "model-x Input $2 / 1M tokens", brief: "", ...patch });

describe("按实际用量试算费用", () => {
  it("缓存包含在总输入中，分别计普通输入、缓存和输出，最后换算人民币", () => {
    const result = estimateApiCost({ input: price(), cached: price({ id: 2, metric: "输入（缓存命中）", amount: .2, price: "$0.2" }), output: price({ id: 3, metric: "输出", amount: 10, price: "$10" }) }, { inputTokens: 1_000_000, cachedTokens: 300_000, outputTokens: 200_000 }, 7.2);
    expect(result.totalCny).toBeCloseTo(24.912, 8);
    expect(result.lines.map((line) => line.tokens)).toEqual([700_000, 300_000, 200_000]);
    expect(result.lines[0].price.excerpt).toContain("Input $2");
  });
  it("零用量不要求报价，免费但币种未知的行仍能得到零费用", () => {
    expect(estimateApiCost({}, { inputTokens: 0, cachedTokens: 0, outputTokens: 0 }, 7.2).totalCny).toBe(0);
    expect(estimateApiCost({ input: price({ amount: 0, price: "免费", currency: "" }) }, { inputTokens: 1e6, cachedTokens: 0, outputTokens: 0 }, 7.2).totalCny).toBe(0);
  });
  it("人民币报价不会再次乘美元汇率", () => {
    expect(estimateApiCost({ input: price({ amount: 2, currency: "CNY" }) }, { inputTokens: 1e6, cachedTokens: 0, outputTokens: 0 }, 8).totalCny).toBe(2);
  });
  it("缺少有用量的计价项、跨模型和缓存量超过输入时拒绝算出误导总价", () => {
    expect(() => estimateApiCost({}, { inputTokens: 1, cachedTokens: 0, outputTokens: 0 }, 7.2)).toThrow("普通输入");
    expect(() => estimateApiCost({ input: price(), output: price({ metric: "输出", product: "other-model" }) }, { inputTokens: 1, cachedTokens: 0, outputTokens: 1 }, 7.2)).toThrow("同一来源");
    expect(() => estimateApiCost({}, { inputTokens: 1, cachedTokens: 2, outputTokens: 0 }, 7.2)).toThrow("不能超过");
    expect(() => estimateApiCost({ input: price({ amount: null }) }, { inputTokens: 1, cachedTokens: 0, outputTokens: 0 }, 7.2)).toThrow("金额");
  });
  it.each([NaN, Infinity, -1, 1e13])("拒绝异常用量 %s", (inputTokens) => {
    expect(() => estimateApiCost({ input: price() }, { inputTokens, cachedTokens: 0, outputTokens: 0 }, 7.2)).toThrow();
  });
  it("缓存写入、存储与非 token 计费不会被当作缓存读取", () => {
    expect(apiMetric(price({ metric: "缓存写入" }))).toBe("other");
    expect(apiMetric(price({ metric: "缓存存储", unit: "每百万 token 每小时" }))).toBe("other");
    expect(apiMetric(price({ metric: "输入（缓存未命中）" }))).toBe("input");
    expect(apiMetric(price({ metric: "输出", unit: "每张" }))).toBe("other");
  });
});

describe("订阅体检", () => {
  it("区分年费摊算、按年付的每月价格和月付，保留一次付款金额", () => {
    expect(planMonthlyCost(price({ kind: "plan", amount: 120, unit: "每年" }), 7.2)).toEqual({ monthlyCny: 72, upfrontCny: 864, annual: true });
    expect(planMonthlyCost(price({ kind: "plan", amount: 20, unit: "每席位每月", condition: "按年付费" }), 7.2)).toEqual({ monthlyCny: 144, upfrontCny: 1728, annual: true });
    expect(planMonthlyCost(price({ kind: "plan", amount: null, unit: "每月", quota: "100 次" }), 7.2)).toBeNull();
    expect(planMonthlyCost(price({ kind: "plan", unit: "每次" }), 7.2)).toBeNull();
  });
  it("按份数统计支出、低使用与用途重叠，零天使用不产生无穷数", () => {
    const items: Subscription[] = [{ id: "a", name: "A", monthlyCny: 100, quantity: 2, daysUsed: 0, purpose: "编程" }, { id: "b", name: "B", monthlyCny: 50, quantity: 1, daysUsed: 10, purpose: " 编程 " }];
    expect(auditSubscriptions(items, 200)).toEqual({ totalCny: 250, yearlyCny: 3000, overBudgetCny: 50, lowUsage: ["a"], overlapping: [["a", "b"]], perDay: [{ id: "a", cny: null }, { id: "b", cny: 5 }] });
    expect(() => auditSubscriptions([{ ...items[0], monthlyCny: NaN }], 0)).toThrow();
    expect(() => auditSubscriptions([{ ...items[0], daysUsed: 32 }], 0)).toThrow();
  });
});
