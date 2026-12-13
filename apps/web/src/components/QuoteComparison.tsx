import { useEffect, useMemo, useState } from "react";
import { Link, useSearchParams } from "react-router-dom";
import { preferredQuote } from "../quote-link";
import type { HistoricalPrice, QuoteComparison, QuotePair } from "@followup/core/quotes";
import type { HistoryBody, HistoryChoice } from "../insight-types";
import { request } from "../api";
import { quoteExample } from "@followup/core/quote-example";
import { QuoteEvidence } from "./QuoteEvidence";

const sample = quoteExample();
const daysBetween = (from: string, to: string) => Math.round((Date.parse(to) - Date.parse(from)) / 86_400_000);
const number = (n: number, digits = 0) => n.toLocaleString("zh-CN", { minimumFractionDigits: digits, maximumFractionDigits: 8 });
const amount = (n: number, currency: string) => (currency === "USD" ? "$" : currency === "CNY" ? "¥" : currency) + number(n, 2);
const first = (pair: QuotePair) => (pair.before ?? pair.after)!;
const conditions = (row: HistoricalPrice) => JSON.stringify([row.kind, row.tier, row.condition, row.unit, row.currency, row.quota, row.reset]);
const describe = (row: HistoricalPrice) => [row.tier, row.condition, row.currency, row.unit, row.quota, row.reset].filter(Boolean).join(" · ");

export function QuoteExample() {
  return <section className="insight-panel quote-section">
    <div className="quote-title"><span className="demo-label">只读演示</span><h2>两次采价，相差多少？</h2>
      <Link to="/history?compare=1">对照本机记录 →</Link></div>
    <p className="insight-muted">演示使用两份公开价目存档的标准档节选。数据独立于当前数据库，差额按下方原行计算。</p>
    <Compared result={sample} />
  </section>;
}

export function QuoteComparePanel({ choice, left, right, onDates }: {
  choice: HistoryChoice; left: string; right: string; onDates: (left: string, right: string) => void;
}) {
  const [search] = useSearchParams();
  const { sourceId, vendor, name } = choice;
  const [samples, setSamples] = useState<HistoryBody["samples"]>();
  const [calendarError, setCalendarError] = useState("");
  useEffect(() => {
    const controller = new AbortController();
    request<Pick<HistoryBody, "samples">>(`/api/ledger/history/samples?sourceId=${encodeURIComponent(sourceId)}`, { signal: controller.signal })
      .then((body) => { if (!controller.signal.aborted) setSamples(body.samples); })
      .catch((reason: Error) => { if (!controller.signal.aborted) setCalendarError(reason.message); });
    return () => controller.abort();
  }, [sourceId]);
  const days = (samples ?? []).filter((sample) => sample.successes > 0).map((sample) => sample.day);
  const to = right || days[0] || "";
  const from = left || days.find((day) => day < to) || "";
  const [result, setResult] = useState<QuoteComparison>();
  const [error, setError] = useState("");
  const valid = from && to && from < to;
  useEffect(() => {
    setError(""); setResult(undefined);
    if (!valid) return;
    const controller = new AbortController();
    const query = new URLSearchParams({ sourceId, name, from, to });
    request<QuoteComparison>(`/api/ledger/history/compare?${query}`, { signal: controller.signal })
      .then((body) => { if (!controller.signal.aborted) setResult(body); })
      .catch((reason: Error) => { if (!controller.signal.aborted) setError(reason.message); });
    return () => controller.abort();
  }, [sourceId, name, from, to, valid]);

  return <section className="insight-panel quote-section" aria-labelledby="compare-title">
    <div className="quote-title"><h2 id="compare-title">双日期报价对照</h2><Link to="/history?example=sol">查看跨日演示 →</Link></div>
    <div className="quote-dates">
      <label>较早日期<input type="date" list="sample-days" value={from} onChange={(event) => onDates(event.target.value, to)} /></label>
      <label>较晚日期<input type="date" list="sample-days" value={to} onChange={(event) => onDates(from, event.target.value)} /></label>
      <datalist id="sample-days">{days.map((date) => <option key={date} value={date} />)}</datalist>
      {days.length >= 2 ? <div className="date-shortcuts">
        <button type="button" className="secondary-button" onClick={() => onDates(days[1], days[0])}>近两次采样日</button>
        {days.length > 2 ? <button type="button" className="secondary-button" onClick={() => onDates(days.at(-1)!, days[0])}>最早与最近</button> : null}
      </div> : null}
    </div>
    {samples ? <p className="insight-muted">{sourceId} · {vendor} · {name} · 该来源有 {days.length} 个成功采样日。取北京时间当天最后一次完整快照，不用其他日期补值。</p> : null}
    {calendarError ? <p role="alert" className="insight-error">{calendarError}</p> : !samples ? <p role="status">正在读取采样日期…</p> : !from || !to ? <p className="evidence-limit">需要两个不同的采样日。{days.length === 1 ? `目前仅有 ${days[0]} 的采样。` : "请选取两天。"}</p>
      : !valid ? <p className="insight-error" role="alert">较早日期必须早于较晚日期。</p>
        : error ? <p className="insight-error" role="alert">{error}</p>
          : result && result.from === from && result.to === to && result.sourceId === sourceId && result.name === name ?
            <Compared key={from + to} result={result} preferred={preferredQuote(result.pairs, search)} /> : <p role="status">正在核对两端的报价条件…</p>}
  </section>;
}

function Compared({ result, preferred }: { result: QuoteComparison; preferred?: string | null }) {
  const { pairs, from, to } = result;
  const [key, setKey] = useState("");
  const [side, setSide] = useState<"before" | "after">("after");
  const [millions, setMillions] = useState(10);
  const groups = useMemo(() => new Map(pairs.map((pair) => [conditions(first(pair)), describe(first(pair))])), [pairs]);
  const pair = pairs.find((item) => item.key === (key || preferred)) ?? pairs[0];
  if (!pair) return <p role="status" className="evidence-limit">{!result.firstAt || !result.lastAt ? "所选日期缺少完整观测。" : "两天的快照中都没有所选条目。"}没有可对照的报价。</p>;
  const row = first(pair);
  const choices = pairs.filter((item) => conditions(first(item)) === conditions(row));
  const { delta, percent, before, after } = pair;
  const detail = pair[side];
  const direction = delta === null ? "" : delta > 0 ? "增加" : delta < 0 ? "减少" : "持平";
  const monetary = (n: number) => amount(n, row.currency);
  const quote = (item: HistoricalPrice | null, at: string, target: "before" | "after") =>
    <button type="button" className="quote-day" aria-pressed={side === target} onClick={() => setSide(target)}>
      <time>{target === "before" ? from : to}</time>
      <strong>{!at ? "未采样" : !item ? "缺少此项" : item.amount == null ? item.price || "无标价" : monetary(item.amount)}</strong>
      <span>{item ? "核对当日原文" : "查看缺失原因"}</span>
    </button>;
  return <div className="compared" aria-live="polite">
    <div className="quote-values">
      {preferred === null && !key ? <p className="evidence-limit">两天的快照中未能唯一定位原计价项。下方展示其他报价，请核对条件后选择。</p> : null}
      <div className="quote-title"><h3>{result.name}</h3>
        {choices.length > 1 ? <div className="segmented" role="group" aria-label="对照计价项">
          {choices.map((item) => <button type="button" key={item.key} aria-pressed={item.key === pair.key} onClick={() => setKey(item.key)}>{first(item).metric}</button>)}
        </div> : <b>{row.metric}</b>}
      </div>
      {groups.size > 1 ? <label className="quote-tier">档位、条件及单位<select value={conditions(row)} onChange={(event) => {
        const options = pairs.filter((item) => conditions(first(item)) === event.target.value);
        setKey((options.find((item) => first(item).metric === row.metric) ?? options[0]).key);
      }}>{[...groups].map(([id, label]) => <option value={id} key={id}>{label}</option>)}</select></label> : null}
      <p className="quote-terms">{describe(row)}</p>
      <div className="quote-vs">{quote(before, result.firstAt, "before")}
        <div className="quote-gap"><strong className={delta && delta > 0 ? "dearer" : ""}>{delta === null ? "不可比" : percent === null ? "基价为零" : `${percent > 0 ? "+" : ""}${number(percent)}%`}</strong>
          <span>相隔 {daysBetween(from, to)} 天</span></div>
        {quote(after, result.lastAt, "after")}
      </div>
      {delta !== null ? <p className="quote-conclusion">{row.metric} · {row.unit}单价{direction}{delta ? ` ${monetary(Math.abs(delta))}` : ""}</p> : null}
      <p className="evidence-limit">{pair.reason || "差额只代表两个采样时点。仅凭这两份记录，无法确定中间的具体调价日。"}</p>
    </div>
    <div className="quote-proof"><h3>{side === "before" ? from : to} 存档</h3>
      {detail ? <QuoteEvidence row={detail} /> : <p>{!(side === "before" ? result.firstAt : result.lastAt) ? "这一天没有成功的完整快照。" : "当日快照中无同档位、条件、单位和币种的该项报价。"}</p>}
    </div>
    {delta !== null && /^(?:每)?百万\s*token$/iu.test(row.unit) && before?.amount != null && after?.amount != null ? <div className="usage-control">
      <label><span>固定用量试算 · {row.metric} <b>{number(millions * 100)} 万 token</b></span>
        <input type="range" min="1" max="100" step="1" aria-label="用量（百万 token）" value={millions} onChange={(event) => setMillions(Number(event.target.value))} />
      </label>
      <div><strong>{monetary(before.amount * millions)} → {monetary(after.amount * millions)}</strong>
        <p>只计算所选一项，{delta ? `${delta > 0 ? "多付" : "少付"} ${monetary(Math.abs(delta) * millions)}` : "费用相同"}。</p></div>
    </div> : null}
  </div>;
}
