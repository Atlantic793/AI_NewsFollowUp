import { splitRow, stripMd } from "./parse/text.js";
import type { CostPrice } from "./cost.js";

export interface HistoricalPrice extends CostPrice { validFrom?: string; validUntil?: string; archiveHash?: string }
export interface QuoteSnapshot { day: string; observedAt: string; rows: HistoricalPrice[] }
export interface QuotePair {
  key: string;
  before: HistoricalPrice | null;
  after: HistoricalPrice | null;
  delta: number | null;
  percent: number | null;
  reason: string;
}
export interface QuoteComparison {
  from: string; to: string; name: string; sourceId: string;
  firstAt: string; lastAt: string; pairs: QuotePair[];
}

export function quoteKey(row: CostPrice) {
  return JSON.stringify([row.sourceId, row.kind, row.product, row.tier, row.metric, row.condition, row.currency, row.unit, row.quota, row.reset]);
}

function group(rows: HistoricalPrice[]) {
  const map = new Map<string, HistoricalPrice[]>();
  for (const row of rows) {
    const key = quoteKey(row);
    const list = map.get(key) ?? [];
    list.push(row);
    map.set(key, list);
  }
  return map;
}

function unavailable(row: HistoricalPrice | null, day: string) {
  if (!row) return "另一端缺少相同档位、条件、单位和币种的报价";
  if (row.validFrom && row.validFrom > day) return "该日尚未到原文明示的起始日期";
  if (row.validUntil && row.validUntil < day) return "该日已超过原文明示的截止日期";
  if (row.amount === null || !Number.isFinite(row.amount)) return "原文没有可计算的数值";
  if (!row.currency || !row.unit) return "未注明币种或单位";
  return "";
}

/** 两端只用所选日最后一次完整观测。未采样、缺项和零价分别处理。 */
export function compareQuotes(first: QuoteSnapshot, last: QuoteSnapshot): QuotePair[] {
  const left = group(first.rows), right = group(last.rows);
  const pairs = [...new Set([...left.keys(), ...right.keys()])].map((key) => {
    const before = left.get(key)?.[0] ?? null, after = right.get(key)?.[0] ?? null;
    const reason = !first.observedAt || !last.observedAt ? "所选日期缺少完整观测"
      : (left.get(key)?.length ?? 0) > 1 || (right.get(key)?.length ?? 0) > 1 ? "同一条件有多条记录，请核验来源"
        : unavailable(before, first.day) || unavailable(after, last.day);
    const delta = !reason && before?.amount != null && after?.amount != null ? Number((after.amount - before.amount).toPrecision(12)) : null;
    const percent = delta !== null && before?.amount ? Number((100 * delta / before.amount).toFixed(4)) : null;
    return { key, before, after, delta, percent, reason };
  });
  return pairs.sort((a, b) => Number(Boolean(a.reason)) - Number(Boolean(b.reason)) || Number(Boolean(b.delta)) - Number(Boolean(a.delta)));
}

type CellPrice = Pick<CostPrice, "metric" | "condition" | "amount">;

function matchesHeader(header: string, row: CellPrice): boolean {
  if (/短上下文|short context/iu.test(row.condition) && /长上下文|long context/iu.test(header)) return false;
  if (/长上下文|long context/iu.test(row.condition) && /短上下文|short context/iu.test(header)) return false;
  const cached = /缓存|cache|命中/iu.test(header) && !/未命中|miss|uncached/iu.test(header);
  if (/写入|存储|write|storage/iu.test(row.metric)) return false;
  if (/未命中|miss|uncached/iu.test(row.metric)) return /未命中|miss|uncached/iu.test(header);
  if (/缓存|命中|cache/iu.test(row.metric)) return cached && !/写入|存储|write|storage/iu.test(header);
  if (/输出|output/iu.test(row.metric)) return /输出|output|completion/iu.test(header);
  return /输入|input/iu.test(row.metric) && /输入|input|prompt/iu.test(header) && !cached && !/写入|write/iu.test(header);
}

/** 同时核对产品、计价项、上下文和完整金额。重复命中时宁可退回原文。 */
export function locateQuoteCell(excerpt: string, product: string, row: CellPrice) {
  if (row.amount === null || !product) return null;
  const cells = excerpt.split(/\r?\n/u).filter((line) => line.includes("|")).map((line) => splitRow(line).map(stripMd))
    .filter((parts) => !parts.every((part) => /^:?-+:?$/u.test(part)));
  const matches: Array<{ header: string[]; values: string[]; column: number; nameColumn: number }> = [];
  const normalize = (text: string) => text.normalize("NFKC").toLowerCase().trim();
  const isProduct = (part: string) => normalize(part) === normalize(product);
  const isAmount = (part: string) => {
    const match = part.replaceAll(",", "").match(/^(?:(?:USD|CNY|RMB|US)?\s*[$¥￥]?\s*)(\d+(?:\.\d+)?)\s*(?:美元|元|USD|CNY)?$/iu);
    return Boolean(match && Number(match[1]) === row.amount);
  };
  for (let i = 1; i < cells.length; i++) {
    const values = cells[i];
    const header = cells.slice(0, i).reverse().find((line) => line.length === values.length &&
      line.some((cell) => /model|模型|产品|型号/iu.test(cell)));
    if (!header) continue;
    const nameColumn = values.findIndex(isProduct);
    values.forEach((value, column) => {
      if (!isAmount(value)) return;
      if (nameColumn >= 0 && matchesHeader(header[column], row)) matches.push({ header, values, column, nameColumn });
      else if (isProduct(header[column]) && matchesHeader(values[0], row)) matches.push({ header, values, column, nameColumn: 0 });
    });
  }
  return matches.length === 1 ? matches[0] : null;
}
