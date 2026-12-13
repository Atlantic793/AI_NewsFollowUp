import { describe, expect, it } from "vitest";
import { quoteExample } from "@followup/core/quote-example";
import { clearQuoteTerms, preferredQuote, quoteUrl } from "../src/quote-link";

describe("从报价和问答回到对应计价项", () => {
  const { pairs, from, to } = quoteExample();
  const output = pairs.find((pair) => pair.before?.metric === "输出")!;
  const price = output.before!;
  it("使用原币和原始条件定位输出价，并保留两个观测日期", () => {
    const url = quoteUrl({ ...price, currency: "CNY", condition: "短上下文", officialCurrency: price.currency, officialCondition: price.condition }, { left: from, right: to });
    const query = new URL(url, "https://test.invalid").searchParams;
    expect([query.get("left"), query.get("right")]).toEqual([from, to]);
    expect(preferredQuote(pairs, query)).toBe(output.key);
    clearQuoteTerms(query);
    expect(preferredQuote(pairs, query)).toBeUndefined();
  });
  it("条件发生变化或匹配不唯一时提示用户重新选择", () => {
    expect(preferredQuote(pairs, new URLSearchParams({ metric: "输出", condition: "长上下文" }))).toBeNull();
    expect(preferredQuote(pairs, new URLSearchParams({ tier: price.tier }))).toBeNull();
  });
});
