import type { TemporalPrice } from "@followup/core";
import type { QuotePair } from "@followup/core/quotes";

// 列表会换算币种、简化条件，跳转时使用存档原值。
type PriceLink = Pick<TemporalPrice, "currency" | "unit" | "tier" | "metric" | "condition"> & {
  product: string; sourceId: string; officialCondition?: string; officialCurrency?: string;
};
const terms = ["tier", "metric", "condition", "currency", "unit"] as const;
export function quoteUrl(row: PriceLink, dates?: { left: string; right: string }) {
  const search = new URLSearchParams({ sourceId: row.sourceId, name: row.product, compare: "1", ...dates });
  const official = { ...row, condition: row.officialCondition ?? row.condition, currency: row.officialCurrency ?? row.currency };
  for (const term of terms) search.set(term, official[term]);
  return `/history?${search}`;
}

export function preferredQuote(pairs: QuotePair[], search: URLSearchParams) {
  const requested = terms.filter((term) => search.has(term));
  if (!requested.length) return undefined;
  const choices = pairs.filter((pair) => {
    const row = pair.before ?? pair.after;
    return row && requested.every((term) => search.get(term) === row[term]);
  });
  return choices.length === 1 ? choices[0].key : null;
}

export function clearQuoteTerms(search: URLSearchParams) {
  for (const term of terms) search.delete(term);
}
