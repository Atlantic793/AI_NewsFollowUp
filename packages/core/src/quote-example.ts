import { splitRow } from "./parse/text.js";
import { compareQuotes, type QuoteComparison, type QuoteSnapshot } from "./quote-comparison.js";

// 两份已核对的 P01 公开价目页节选。只读演示与本机数据库隔离，保留原文件指纹。
const records = [
  {
    "raw": "    Prices per 1M tokens.\n### Standard pricing data\n| Model | Short context input | Short context output | Short context cached input | Short context 30m write | Short context 12h write | Long context input | Long context output | Long context cached input | Long context 30m write | Long context 12h write |\n| gpt-5.6-sol | $4.00 | $20.00 | $0.40 | $5.00 | $10.00 | $8.00 | $30.00 | $0.80 | $10.00 | $20.00 |",
    "hash": "88f7825ffddb006fefea4d3838831bd3deaed6f72df6914ad79aefa021d51355",
    "at": "2026-11-21T23:41:49+08:00"
  },
  {
    "raw": "    Prices per 1M tokens.\n### Standard pricing data\n| Model | Short context input | Short context output | Short context cached input | Short context 30m write | Short context 12h write | Long context input | Long context output | Long context cached input | Long context 30m write | Long context 12h write |\n| gpt-5.6-sol | $5.00 | $30.00 | $0.50 | $6.25 | $12.50 | $10.00 | $45.00 | $1.00 | $12.50 | $25.00 |",
    "hash": "ce428a9782c1cfb18aa269b49e918199863fb4d398687b49854666b33beac903",
    "at": "2026-12-03T22:07:33+08:00"
  }
];

function snapshot(record: typeof records[number]): QuoteSnapshot {
  const cells = splitRow(record.raw.split("\n").at(-1)!);
  const rows = ["输入", "输出", "缓存读取"].map((metric, i) => ({
    id: i + 1, vendor: "OpenAI", sourceId: "P01", product: cells[0], tier: "标准", kind: "api" as const,
    metric, condition: "Flagship models · 短上下文 ≤272K", currency: "USD" as const, unit: "每百万 token", price: cells[i + 1],
    amount: Number(cells[i + 1].slice(1)), page: "https://developers.openai.com/api/docs/pricing",
    fetchedAt: record.at, quota: "", reset: "", excerpt: record.raw, brief: "", archiveHash: record.hash,
  }));
  return { day: record.at.slice(0, 10), observedAt: record.at, rows };
}

export function quoteExample(): QuoteComparison {
  const [first, last] = records.map(snapshot);
  return { sourceId: "P01", name: first.rows[0].product, from: first.day, to: last.day,
    firstAt: first.observedAt, lastAt: last.observedAt, pairs: compareQuotes(first, last) };
}
