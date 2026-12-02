import type { CleanedSet, PriceRow, RankRow } from "@followup/core";

const DROP_RATIO = 0.5;
const MIN_BASELINE_ROWS = 4;

/** 仅检查有稳定规模的价目与排名；动态资讯/热榜本身会滚动，零条仍由原有没抽出流程处理。 */
export function assessSnapshot(previous: CleanedSet, next: CleanedSet): string[] {
  if (previous.column !== next.column || (next.column !== "price" && next.column !== "rank")) return [];
  const reasons: string[] = [];
  const label = next.column === "price" ? "价目" : "排名";

  if (previous.rows.length >= MIN_BASELINE_ROWS && next.rows.length > 0 && next.rows.length <= previous.rows.length * DROP_RATIO) {
    reasons.push(`${label}条目数量骤减：${previous.rows.length} → ${next.rows.length}`);
  }

  if (next.column === "price") {
    const invalid = next.rows.filter((row) => invalidPrice(row)).length;
    if (invalid > 0) reasons.push(`价目关键字段异常：${invalid} 条缺少产品、计价项或价格`);
  } else {
    const invalid = next.rows.filter((row) => invalidRank(row)).length;
    if (invalid > 0) reasons.push(`排名关键字段异常：${invalid} 条缺少有效名次、模型或分数`);
  }
  return reasons;
}

function invalidPrice(row: PriceRow): boolean {
  return !row.product.trim() || !row.metric.trim() || !row.price.trim()
    || (row.amount !== null && !Number.isFinite(row.amount));
}

function invalidRank(row: RankRow): boolean {
  const score = Number.parseFloat(row.score.replace(/[^\d.-]/g, ""));
  return !Number.isInteger(row.rank) || row.rank < 1 || !row.model.trim()
    || !row.score.trim() || !Number.isFinite(score) || !Number.isFinite(row.scoreValue);
}
