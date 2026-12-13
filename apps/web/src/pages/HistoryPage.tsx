import { useEffect, useRef, useState } from "react";
import { Link, useSearchParams } from "react-router-dom";
import { clearQuoteTerms } from "../quote-link";
import { QuoteComparePanel, QuoteExample } from "../components/QuoteComparison";
import { HistoryChart, seriesKey } from "../components/HistoryChart";
import { QuoteCell } from "../components/QuoteEvidence";
import { request } from "../api";
import { InsightLayout, fullTime } from "../components/InsightLayout";
import type { HistoryBody, HistoryChoice, HistoryPoint } from "../insight-types";

const choiceKey = (choice: HistoryChoice) => JSON.stringify([choice.sourceId, choice.name]);

export function HistoryPage() {
  const [params, setParams] = useSearchParams();
  const [search, setSearch] = useState("");
  const example = params.get("example") === "sol";
  const [choices, setChoices] = useState<HistoryChoice[]>([]);
  const [data, setData] = useState<HistoryBody | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [onlyChanges, setOnlyChanges] = useState(true);
  const [series, setSeries] = useState("");
  const [loadingMore, setLoadingMore] = useState(false);
  const olderController = useRef<AbortController | null>(null);
  const historyKeyRef = useRef("");
  const requested = params.get("name");
  const compare = params.get("compare") === "1";
  const selected = requested
    ? choices.find((choice) => choice.sourceId === params.get("sourceId") && choice.name === requested)
    : choices.find((choice) => choice.sourceId === params.get("sourceId")) ?? (compare ? choices.find((item) => item.column === "price") : choices[0]);
  const showCompare = compare && selected?.column === "price";
  const needle = search.trim().toLocaleLowerCase();
  const options = choices.filter((choice) => choice === selected || (!showCompare || choice.column === "price") &&
    (!needle || `${choice.vendor} ${choice.name} ${choice.sourceLabel}`.toLocaleLowerCase().includes(needle)));
  const sourceId = selected?.sourceId ?? "";
  const name = selected?.name ?? "";
  const from = params.get("from") ?? "";
  const to = params.get("to") ?? "";
  historyKeyRef.current = JSON.stringify([sourceId, name, from, to]);
  useEffect(() => {
    if (example) return;
    let active = true;
    request<{ choices: HistoryChoice[] }>("/api/ledger/history/catalog").then((body) => { if (active) { setChoices(body.choices); setLoading(false); } }).catch((reason: Error) => { if (active) { setError(reason.message); setLoading(false); } });
    return () => { active = false; };
  }, [example]);
  useEffect(() => {
    if (example || showCompare || !sourceId || !name) { setData(null); setLoadingMore(false); if (showCompare) { setError(""); setLoading(false); } return; }
    let active = true;
    setLoading(true); setError(""); setData(null); setLoadingMore(false); setSeries("");
    olderController.current?.abort();
    const controller = new AbortController();
    const query = new URLSearchParams({ sourceId, name, limit: "30", offset: "0", ...(from ? { from } : {}), ...(to ? { to } : {}) });
    request<HistoryBody>(`/api/ledger/history?${query}`, { signal: controller.signal }).then((body) => { if (active) setData(body); }).catch((reason: Error) => { if (active && !controller.signal.aborted) setError(reason.message); }).finally(() => { if (active) setLoading(false); });
    return () => { active = false; controller.abort(); olderController.current?.abort(); };
  }, [sourceId, name, from, to, example, showCompare]);

  async function loadEarlier() {
    if (!data?.hasMore || loadingMore) return;
    const controller = new AbortController();
    olderController.current?.abort();
    olderController.current = controller;
    const requestKey = historyKeyRef.current;
    setLoadingMore(true); setError("");
    const query = new URLSearchParams({ sourceId, name, limit: String(data.limit || 30), offset: String(data.points.length), ...(from ? { from } : {}), ...(to ? { to } : {}) });
    try {
      const earlier = await request<HistoryBody>(`/api/ledger/history?${query}`, { signal: controller.signal });
      setData((current) => {
      if (!current || historyKeyRef.current !== requestKey || current.source.id !== earlier.source.id || current.name !== earlier.name) return current;
        const merged = new Map([...earlier.points, ...current.points].map((point) => [point.id, point]));
        const points = [...merged.values()].sort((left, right) => Date.parse(left.observedAt) - Date.parse(right.observedAt));
        return { ...current, points, total: earlier.total, hasMore: earlier.hasMore, limit: earlier.limit };
      });
    } catch (reason) { if (!controller.signal.aborted && reason instanceof Error) setError(reason.message); }
    finally { if (olderController.current === controller) { olderController.current = null; setLoadingMore(false); } }
  }
  function changeParams(changes: Record<string, string>) {
    const next = new URLSearchParams(params);
    if (changes.name !== undefined && (changes.name !== name || changes.sourceId !== sourceId)) clearQuoteTerms(next);
    for (const [key, value] of Object.entries(changes)) { if (value) next.set(key, value); else next.delete(key); }
    setParams(next);
  }
  if (example) return <InsightLayout title="双日期报价对照" intro="同一模型、同一档位，核对两次采集时的价格与原文。"><QuoteExample /><Link to="/ask?view=demo">返回问答演示</Link></InsightLayout>;
  const points = data?.points ?? [];
  const shown = points.filter((point) => !onlyChanges || point.baseline || point.current || point.changes.length > 0).slice().reverse();
  const seriesOptions = [...new Map(points.flatMap((point) => point.rows.map((row) => [seriesKey(row), "product" in row ? [row.tier, row.metric, row.condition, row.unit, row.currency].filter(Boolean).join(" / ") : "名次（数值越小越靠前）"] as const))).entries()];
  const activeSeries = seriesOptions.some(([key]) => key === series) ? series : seriesOptions[0]?.[0] ?? "";
  return <InsightLayout title="历史时间线" intro="按北京时间回看采集快照。公告发布日期、采集日和条款生效日分别显示。">
    <div className="history-switch">
      <div className="segmented" role="group" aria-label="历史视图">
        <button type="button" aria-pressed={!showCompare} onClick={() => changeParams({ compare: "" })}>观测趋势</button>
        <button type="button" aria-pressed={showCompare} onClick={() => {
          const target = selected?.column === "price" ? selected : choices.find((choice) => choice.column === "price");
          changeParams({ sourceId: target?.sourceId ?? "", name: target?.name ?? "", compare: "1", from: "", to: "" });
        }}>双日期报价对照</button>
      </div>
      {!showCompare ? <Link to="/history?example=sol">查看跨日演示 →</Link> : null}
    </div>
    <section className="insight-panel history-picker"><div className="insight-controls history-controls">
      <label>筛选条目<input type="search" aria-label="搜索历史条目" placeholder="模型、厂商或来源" value={search} onChange={(event) => setSearch(event.target.value)} /></label>
      <label>模型 / 套餐{showCompare ? "" : " / 榜单"}<select aria-label="模型 / 套餐 / 榜单" value={selected ? choiceKey(selected) : ""} onChange={(event) => {
        const choice = choices.find((item) => choiceKey(item) === event.target.value);
        if (choice) changeParams({ sourceId: choice.sourceId, name: choice.name, left: "", right: "" });
      }}><option value="" disabled>请选择已记录的条目</option>{options.map((choice) => <option key={choiceKey(choice)} value={choiceKey(choice)}>{choice.vendor} / {choice.name} / {choice.sourceLabel}</option>)}</select></label>
      {!showCompare ? <><label>开始日期<input aria-label="开始日期" type="date" value={from} onChange={(event) => changeParams({ from: event.target.value })} /></label>
      <label>结束日期<input aria-label="结束日期" type="date" value={to} onChange={(event) => changeParams({ to: event.target.value })} /></label>
      <button type="button" className="secondary-button" onClick={() => changeParams({ from: "", to: "" })}>全部时间</button></> : null}
    </div>{needle ? <p className="insight-muted">下拉列表已按搜索词筛选，保留当前选择。</p> : null}</section>
    {error ? <p className="insight-error" role="alert">{error}</p> : null}
    {loading ? <p className="insight-empty" role="status">正在读取历史记录…</p> : !selected && !error ? <p className="insight-empty">{requested ? "当前数据库没有该来源的这条记录，请另选条目。" : <>还没有可用记录。<Link to="/collect">去采集建立第一份快照</Link>，或<Link to="/history?example=sol">打开只读演示</Link>。</>}</p> : null}
    {selected && showCompare ? <QuoteComparePanel key={choiceKey(selected)} choice={selected} left={params.get("left") || ""} right={params.get("right") || ""} onDates={(left, right) => changeParams({ left, right })} /> : null}
    {data && !showCompare && !points.length ? <p className="insight-empty">所选日期内没有记录，可扩大日期范围。</p> : null}
    {data && !showCompare && points.length > 0 ? <>
      <section className="insight-panel"><div className="insight-section-head"><h2>{data.name}</h2><a href={data.source.page} target="_blank" rel="noreferrer">{data.source.vendor} {data.source.label} · 官网</a></div>
        <label className="insight-wide-label">趋势计价项<select aria-label="趋势计价项" value={activeSeries} onChange={(event) => setSeries(event.target.value)}>{seriesOptions.map(([key, label]) => <option key={key} value={key}>{label}</option>)}</select></label>
        <HistoryChart key={activeSeries} history={data} series={activeSeries} /></section>
      <div className="insight-section-head timeline-heading"><h2>{points.length} / {data.total} 次采集记录已加载</h2><label><input type="checkbox" checked={onlyChanges} onChange={(event) => setOnlyChanges(event.target.checked)} /> 仅显示首次记录、变化和最新快照</label></div>
      <ol className="history-timeline">{shown.map((point) => <li key={point.id}><div className="timeline-date"><time>{fullTime(point.observedAt)}</time><span>{point.current ? "当前快照" : point.baseline ? "首次记录" : "历史快照"}</span>{!point.observedAt && point.archivedAt ? <small>归档于 {fullTime(point.archivedAt)}</small> : null}</div><article className="insight-panel timeline-record"><h3>{point.baseline ? "建立记录基线" : point.rows.length === 0 ? "该条目已不在本次来源记录中" : point.changes.length ? `${point.changes.length} 处变化` : "本次记录没有字段变化"}</h3>{point.changes.length ? <ul className="history-changes">{point.changes.map((change, index) => <li key={index}><strong>{change.label}</strong><span>{change.field === "row" ? change.newValue : `${change.field}：${change.oldValue || "空"} → ${change.newValue || "空"}`}</span></li>)}</ul> : null}<details open={point.current || shown.length === 1}><summary>查看当时的字段与原文（{point.rows.length} 行）</summary><SnapshotRows point={point} /></details></article></li>)}</ol>
      {data.hasMore ? <button type="button" className="secondary-button" disabled={loadingMore} onClick={() => void loadEarlier()}>{loadingMore ? "正在读取更早记录…" : "加载更早的 30 次记录"}</button> : null}
    </> : null}
  </InsightLayout>;
}

function SnapshotRows({ point }: { point: HistoryPoint }) {
  return <div className="snapshot-rows">{point.rows.length === 0 ? <p className="insight-muted">本次完整快照中没有这项记录；之前的原文仍保留在较早快照中。</p> : point.rows.map((row, index) => <section key={index} className="snapshot-row">{"product" in row ? <><h4>{row.tier} / {row.metric} / {row.price} {row.unit}</h4><p>{row.condition || "适用条件未注明"}</p>{row.quota || row.reset ? <p>额度：{row.quota || "未注明"}；重置：{row.reset || "未注明"}</p> : null}</> : <><h4>第 {row.rank} 名 / 分数 {row.score}</h4><p>榜单日期：{row.boardDate || "未注明"}；票数：{row.votes || "未注明"}</p></>}{"product" in row ? <QuoteCell product={row.product} price={row} excerpt={row.excerpt} /> : <pre>{row.excerpt}</pre>}</section>)}</div>;
}
