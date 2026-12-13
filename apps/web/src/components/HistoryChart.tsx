import { useState } from "react";
import { shanghaiDate } from "@followup/core/text";
import { quoteKey, type HistoricalPrice } from "@followup/core/quotes";
import type { HistoryBody } from "../insight-types";
import type { RankView } from "../types";
import { fullTime } from "./InsightLayout";
import { QuoteEvidence } from "./QuoteEvidence";

export const seriesKey = (row: HistoricalPrice | RankView) => "product" in row ? quoteKey(row) : "rank";
const dayOf = (at: string) => Number.isFinite(Date.parse(at)) ? shanghaiDate(new Date(at)) : "";
const dayMs = 86_400_000;
const dayStart = (date: string) => Date.parse(date + "T00:00:00+08:00");
const label = (n: number) => n.toLocaleString("zh-CN", { maximumFractionDigits: 7 });

export function HistoryChart({ history, series }: { history: HistoryBody; series: string }) {
  const [active, setActive] = useState("");
  const [hover, setHover] = useState("");
  const samples = history.points.map((point) => {
    const rows = point.rows.filter((item) => seriesKey(item) === series);
    const row = rows.length === 1 ? rows[0] : null;
    const value = row && ("product" in row ? row.amount : row.rank);
    const day = dayOf(point.observedAt);
    const outside = row && "product" in row && ((row.validFrom && row.validFrom > day) || (row.validUntil && row.validUntil < day));
    return { point, day, row, at: Date.parse(point.observedAt), value: !outside && value !== null && Number.isFinite(value) ? value : null };
  });
  const values = samples.flatMap((sample) => sample.value === null ? [] : [sample.value]);
  if (!values.length) return <p className="insight-empty">没有可绘制的同条件数值。超出明示有效期、存在歧义或缺少数值的记录保留在下方原文中。</p>;
  const min = Math.min(...values), max = Math.max(...values);
  const start = samples[0].at, end = samples.at(-1)!.at;
  const dated = samples.every((sample) => Number.isFinite(sample.at)) && end > start;
  const x = (time: number, index = 0) => dated ? 84 + (time - start) / (end - start) * 670
    : samples.length === 1 ? 420 : 84 + index / (samples.length - 1) * 670;
  const y = (value: number) => max === min ? 106 : 46 + (series === "rank" ? value - min : max - value) * 122 / (max - min);
  const dateText = (item: typeof samples[number]) => item.day || "日期未知";
  const caption = (item: typeof samples[number]) => !item.row ? "报价缺失或有歧义" :
    "product" in item.row ? `${item.row.tier} · ${item.row.metric} · ${item.row.price} / ${item.row.unit}` : `第 ${item.row.rank} 名 · ${item.row.score}`;
  const latest = samples.filter((sample) => sample.value !== null).at(-1)!;
  const pinned = samples.find((sample) => sample.point.id === active && sample.value !== null);
  const preview = samples.find((sample) => sample.point.id === hover) ?? pinned ?? latest;
  const failures = history.samples.filter((s) => s.failures && s.day >= samples[0].day && s.day <= samples.at(-1)!.day);
  const notices = history.notices.filter((e) => e.date.length === 10 && e.date >= samples[0].day && e.date <= samples.at(-1)!.day);
  const ticks = max === min ? [max] : [min, max];
  return <figure className="history-chart">
    <div className="trend-readout" aria-live="polite"><span>{fullTime(preview.point.observedAt)} · 北京时间</span><b>{caption(preview)}</b></div>
    <div className="trend-scroll" role="region" aria-label="历史观测图，可左右滚动" tabIndex={0}>
      <svg viewBox="0 0 840 226" role="group" aria-label={`${values.length} 个有效观测点，最低 ${min}，最高 ${max}`}>
        {ticks.map((tick) => <g key={tick}><line x1="84" y1={y(tick)} x2="754" y2={y(tick)} stroke="#cadae2" strokeDasharray="4 4" />
          <text x="58" y={y(tick) + 5} textAnchor="end">{label(tick)}</text></g>)}
        {dated && samples.map((sample, i) => {
          const prev = samples[i - 1];
          if (!prev) return null;
          const gap = Math.round((Date.parse(sample.day) - Date.parse(prev.day)) / dayMs) - 1;
          const missing = gap > 0 || sample.value === null || prev.value === null;
          const left = x(prev.at), right = x(sample.at);
          const markAt = sample.row && "product" in sample.row && sample.row.validFrom ? dayStart(sample.row.validFrom) : NaN;
          const priorEnd = prev.row && "product" in prev.row && prev.row.validUntil ? dayStart(prev.row.validUntil) + dayMs : NaN;
          // 只在原文明确给出首尾相接的有效期时绘制阶梯，其他情况只画采样点。
          if (sample.value !== null && prev.value !== null && priorEnd === markAt && markAt >= prev.at && markAt <= sample.at)
            return <path key={sample.point.id} d={`M ${left} ${y(prev.value)} H ${x(markAt)} V ${y(sample.value)} H ${right}`} fill="none" stroke="#00756e" strokeWidth="2.5" />;
          return missing ? <g key={sample.point.id}><rect x={left} width={Math.max(0, right - left)} y={30} height={153} fill="#de9e35" opacity=".105" />
            {right - left > 116 ? <text x={(left + right) / 2} y="142" textAnchor="middle">{gap > 0 ? `中间 ${gap} 天无快照` : "缺少可比报价"}</text> : null}</g> : null;
        })}
        {dated && failures.map((f) => <rect key={f.day} x={x(Math.max(start, dayStart(f.day)))} width={Math.max(3, x(Math.min(end, dayStart(f.day) + dayMs)) - x(Math.max(start, dayStart(f.day))))} y={30} height="153" fill="#b64628" opacity=".15"><title>{f.day} · {f.failures} 次失败</title></rect>)}
        {dated && [...new Set(notices.map((notice) => notice.date))].map((day) => <path key={day} transform={`translate(${x(Math.max(start, Math.min(end, dayStart(day) + dayMs / 2)))} 16)`} d="M-6 0h12L0 9z" fill="#7453a4"><title>{day} 发布动态</title></path>)}
        {samples.map((sample, i) => sample.value === null ? null : <g key={sample.point.id} role="button" tabIndex={0} className="history-point"
          aria-pressed={sample === pinned} aria-label={`${fullTime(sample.point.observedAt)} ${caption(sample)}，查看原文`}
          onMouseEnter={() => setHover(sample.point.id)} onFocus={() => setHover(sample.point.id)}
          onMouseLeave={() => setHover("")} onBlur={() => setHover("")}
          onClick={() => setActive(sample.point.id)} onKeyDown={(e) => { if (e.key === "Enter" || e.key === " ") { e.preventDefault(); setActive(sample.point.id); } }}
          transform={`translate(${x(sample.at, i)} ${y(sample.value)})`}>
          <circle r="15" fill={preview === sample ? "#00756e22" : "transparent"} />
          <circle r={preview === sample ? 7 : 5} fill="#00756e" stroke="white" strokeWidth="2" />
          <title>{fullTime(sample.point.observedAt)} · {caption(sample)}</title>
        </g>)}
        {samples.length === 1 ? <text x="420" y="211" textAnchor="middle">{dateText(samples[0])}</text> :
          <><text x="84" y="211" textAnchor="middle">{dateText(samples[0])}</text><text x="754" y="211" textAnchor="middle">{dateText(samples.at(-1)!)}</text></>}
      </svg>
    </div>
    <figcaption>{values.length} 次可比观测 · 选择圆点查看当时原文。浅黄为没有连续可比快照的区间。{failures.length ? "浅红为采集失败日。" : ""}{notices.length ? "紫色标记为相关公告日。" : ""}仅在明示有效期连续时绘制阶梯。</figcaption>
    {pinned?.row ? <div className="trend-evidence">
      <button type="button" className="secondary-button" onClick={() => setActive("")}>收起原文</button>
      {"product" in pinned.row ? <QuoteEvidence row={pinned.row} /> : <pre>{pinned.row.excerpt}</pre>}
    </div> : null}
    {failures.length ? <details><summary>{failures.length} 天出现未成功采集</summary>{failures.map((f) => <p key={f.day}>{f.day} · {f.failures} 次未成功，{f.successes} 次成功</p>)}</details> : null}
    {notices.length ? <details><summary>同期相关公告（{notices.length}）</summary>{notices.map((e) => <details key={e.archiveId}><summary>{e.date} · {e.title}</summary><pre>{e.excerpt}</pre></details>)}</details> : null}
  </figure>;
}
