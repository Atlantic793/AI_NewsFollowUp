import { describe, expect, it } from "vitest";
import { compareQuotes, locateQuoteCell, type HistoricalPrice } from "../src/quote-comparison.js";
import { quoteExample } from "../src/quote-example.js";

describe("价格对照", () => {
  const result = quoteExample();
  const row = result.pairs[0].before!;
  function check(patch: Partial<HistoricalPrice>, base: Partial<HistoricalPrice> = {}) {
    return compareQuotes({ day: result.from, observedAt: result.firstAt, rows: [{ ...row, ...base }] },
      { day: result.to, observedAt: result.lastAt, rows: [{ ...row, ...patch }] });
  }

  it("对照案例从原行计算三项差额，精确定位表头和单元格", () => {
    expect(result.pairs.map((pair) => [pair.delta, pair.percent])).toEqual([[1, 25], [10, 50], [.1, 25]]);
    for (const pair of result.pairs) for (const item of [pair.before!, pair.after!]) {
      const cell = locateQuoteCell(item.excerpt, item.product, item)!;
      expect(cell.values[cell.column]).toBe(item.price);
      expect(cell.header[cell.column]).toContain("Short context");
    }
  });

  it.each(["sourceId", "product", "kind", "tier", "metric", "condition", "currency", "unit", "quota", "reset"])("%s 不同的价格不相减", (key) => {
    const pairs = check({ [key]: "异构" });
    expect(pairs).toHaveLength(2);
    expect(pairs.every((pair) => pair.delta === null && pair.percent === null && pair.reason)).toBe(true);
  });

  it("零价、缺失、失效与相同条件多值分别处理", () => {
    expect(check({ amount: 3 }, { amount: 0 })[0]).toMatchObject({ delta: 3, percent: null, reason: "" });
    expect(check({ amount: 0 })[0]).toMatchObject({ delta: -4, percent: -100 });
    expect(check({ amount: null })[0].delta).toBeNull();
    expect(check({ validUntil: "2026-12-02" })[0].delta).toBeNull();
    expect(check({ validFrom: "2027-01-01" })[0].delta).toBeNull();
    expect(compareQuotes({ day: result.from, observedAt: result.firstAt, rows: [row, row] },
      { day: result.to, observedAt: result.lastAt, rows: [row] })[0].reason).toContain("多条");
  });

  it("数字相同也按上下文与计价项区分，歧义、部分数字和其他版本均不高亮", () => {
    const text = "| Model | Short context input | Long context input | Short context cached input | Short context output |\n| gpt-5.6-sol | $4 | $4 | $4 | $4 |";
    expect(locateQuoteCell(text, row.product, row)?.column).toBe(1);
    expect(locateQuoteCell(text, row.product, { ...row, metric: "缓存读取" })?.column).toBe(3);
    expect(locateQuoteCell(text, row.product, { ...row, condition: "" })).toBeNull();
    expect(locateQuoteCell(text, "gpt-5.6", row)).toBeNull();
    expect(locateQuoteCell(text.replaceAll("$4", "$40"), row.product, row)).toBeNull();
    expect(locateQuoteCell("MODEL | gpt-5.6-sol | other\nINPUT | 4 | 99", row.product, row)?.column).toBe(1);
  });
});
