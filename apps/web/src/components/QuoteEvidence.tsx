import { locateQuoteCell } from "@followup/core/quotes";
import { fullTime } from "./InsightLayout";
import type { HistoricalPrice, TemporalPrice } from "@followup/core";

/** 逐条定位当前结论的原句。没有匹配时不退回全局最长引文。 */
export function LiteralEvidence({ text, quotes = [] }: { text: string; quotes?: string[] }) {
  const ranges = quotes.filter(Boolean).map((quote) => ({ offset: text.indexOf(quote), quote }))
    .filter((item) => item.offset >= 0).sort((a, b) => a.offset - b.offset || b.quote.length - a.quote.length);
  let start = 0;
  const parts = ranges.flatMap(({ offset, quote }) => {
    if (offset < start) return [];
    const before = text.slice(start, offset);
    start = offset + quote.length;
    return [before, <mark key={offset}>{quote}</mark>];
  });
  return <pre className="literal-evidence">{parts}{text.slice(start)}</pre>;
}

export function QuoteCell({ product, price, excerpt, quotes, hash }: {
  product: string; price: HistoricalPrice | TemporalPrice; excerpt: string; quotes?: string[]; hash?: string;
}) {
  const match = locateQuoteCell(excerpt, product, price);
  if (!match) return <LiteralEvidence text={excerpt} quotes={quotes} />;
  const { header, values, nameColumn, column } = match;
  const indices = [nameColumn, column, ...header.map((_, i) => i).filter((i) => i !== nameColumn && i !== column &&
    !/write|写入/iu.test(header[i]) && !(/short context/iu.test(header[column]) && /long context/iu.test(header[i])) &&
    !(/long context/iu.test(header[column]) && /short context/iu.test(header[i]))).slice(0, 2)].sort((a, b) => a - b);
  return <div className="quote-snippet">
    <div className="quote-table-wrap" tabIndex={0} role="region" aria-label="报价表头与原行">
      <table><thead><tr>{indices.map((i) => <th scope="col" key={i} className={i === column ? "exact" : ""}>{header[i]}</th>)}</tr></thead>
        <tbody><tr>{indices.map((i) => <td key={i} className={i === column ? "exact" : ""}>{i === column ? <mark>{values[i]}</mark> : values[i]}</td>)}</tr></tbody></table>
    </div>
    <p className="quote-caption">保留同一份价目表的表头和对应行，突出所选计价项。</p>
    <details><summary>展开存档原文{hash ? "与文件指纹" : ""}</summary>
      <LiteralEvidence text={excerpt} quotes={quotes} />
      {hash ? <p className="quote-hash">原文件 SHA-256 <code>{hash}</code></p> : null}
    </details>
  </div>;
}

export function QuoteEvidence({ row }: { row: HistoricalPrice }) {
  return <div className="quote-evidence">
    <div className="quote-meta"><b>{row.sourceId} · {row.vendor}</b><a target="_blank" rel="noreferrer" href={row.page}>查看官网 ↗</a></div>
    <p>采于 {fullTime(row.fetchedAt)} · 北京时间</p>
    <p>{[row.product, row.tier, row.metric, row.condition, row.quota, row.reset].filter(Boolean).join(" · ")}</p>
    {row.validFrom || row.validUntil ? <p>明示期限 {row.validFrom || "起始未知"} 至 {row.validUntil || "截止未知"}</p> : null}
    <QuoteCell product={row.product} price={row} excerpt={row.excerpt} hash={row.archiveHash} />
  </div>;
}
