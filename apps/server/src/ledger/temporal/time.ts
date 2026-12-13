import { shanghaiDate } from "@followup/core";
import { validDigestDay } from "../digests.js";

export function dayOf(at: string): string { return Number.isFinite(Date.parse(at)) ? shanghaiDate(new Date(at)) : ""; }
export function dayStart(day: string): number { return Date.parse(day + "T00:00:00+08:00"); }
export function dayEnd(day: string): number { return dayStart(day) + 86_400_000; }
export function shiftDay(day: string, delta: number): string { return shanghaiDate(new Date(dayStart(day) + delta * 86_400_000)); }
export function isoInstant(value: string): string { return Number.isFinite(Date.parse(value)) ? new Date(value.length === 10 ? value + "T00:00:00+08:00" : value).toISOString() : ""; }

/** 只接受正文明确的“自某日起/某日起生效”，不把任意日期解释为有效期。 */
export function explicitValidFrom(text: string, referenceDay: string): string {
  text = normalizeEnglishDates(text.replace(/\*\*/g, ""));
  const date = String.raw`(?:(\d{4})\s*年\s*)?(\d{1,2})\s*月\s*(\d{1,2})\s*[日号]`;
  const matches = [...text.matchAll(new RegExp(`(?:自|从)\\s*${date}\\s*(?:起|开始|生效)|${date}\\s*(?:起生效|起[，,：: ]|正式生效|生效)`, "gu"))];
  const dates = matches.map((m) => {
    const year = m[1] || m[4] || referenceDay.slice(0, 4);
    const month = m[2] || m[5], day = m[3] || m[6];
    return year && month && day ? `${year}-${month.padStart(2, "0")}-${day.padStart(2, "0")}` : "";
  });
  for (const m of text.matchAll(/(?:自|从|effective(?:\s+(?:from|on))?|starting)\s*(\d{4}-\d{2}-\d{2})\s*(?:起|生效)?/giu)) dates.push(m[1]);
  const valid = [...new Set(dates.filter(validDigestDay))];
  return valid.length === 1 ? valid[0] : "";
}

/** 英文月份转为可核验的日历日期；仅转换明确写出的年月日。 */
export function normalizeEnglishDates(text: string): string {
  const months = ["january", "february", "march", "april", "may", "june", "july", "august", "september", "october", "november", "december"];
  return text.replace(/\b(January|February|March|April|May|June|July|August|September|October|November|December)\s+(\d{1,2}),?\s+(\d{4})\b/giu, (_all, month: string, day: string, year: string) => `${year}-${String(months.indexOf(month.toLowerCase()) + 1).padStart(2, "0")}-${day.padStart(2, "0")}`);
}

export function explicitValidUntil(text: string): string {
  const normalized = normalizeEnglishDates(text.replace(/\*\*/gu, "")).replace(/(?:截止至?|截至|有效期至)\s*(\d{4})年(\d{1,2})月(\d{1,2})日/gu, "$1年$2月$3日止");
  const match = normalized.match(/(\d{4})年(\d{1,2})月(\d{1,2})日(?:及以前|以前|为止|止)/u);
  const day = match ? `${match[1]}-${match[2].padStart(2, "0")}-${match[3].padStart(2, "0")}` : normalized.match(/(?:through|until)\s+(\d{4}-\d{2}-\d{2})/iu)?.[1] ?? "";
  return validDigestDay(day) ? day : "";
}

/** 月精度只在区间比较时展开边界；证据中的发布日期保持原始精度。 */
export function publicationBounds(value: string): [string, string] {
  if (validDigestDay(value)) return [value, value];
  if (/^\d{4}-\d{2}$/u.test(value) && Number(value.slice(5)) >= 1 && Number(value.slice(5)) <= 12) return [value + "-01", value + "-" + new Date(Date.UTC(Number(value.slice(0, 4)), Number(value.slice(5)), 0)).getUTCDate()];
  return ["", ""];
}
