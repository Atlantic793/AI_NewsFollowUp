import { useEffect, useRef, useState } from "react";
import { Link, useSearchParams } from "react-router-dom";
import type { CostPrice } from "@followup/core/cost";
import { request } from "../api";
import { InsightLayout, fullTime } from "../components/InsightLayout";
import type { HistoryBody, HistoryChoice, HistoryPoint } from "../insight-types";
import type { RankView } from "../types";

const choiceKey = (choice: HistoryChoice) => JSON.stringify([choice.sourceId, choice.name]);
const seriesKey = (row: CostPrice | RankView) => "product" in row ? JSON.stringify([row.tier, row.metric, row.condition, row.unit, row.currency]) : "rank";

export function HistoryPage() {
  const [params, setParams] = useSearchParams();
  const [choices, setChoices] = useState<HistoryChoice[]>([]);
  const [data, setData] = useState<HistoryBody | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [onlyChanges, setOnlyChanges] = useState(true);
  const [series, setSeries] = useState("");
  const [loadingMore, setLoadingMore] = useState(false);
  const olderController = useRef<AbortController | null>(null);
  const historyKeyRef = useRef("");
  const selected = choices.find((choice) => choice.sourceId === params.get("sourceId") && choice.name === params.get("name")) ?? choices.find((choice) => choice.sourceId === params.get("sourceId")) ?? choices[0];
  const sourceId = selected?.sourceId ?? "";
  const name = selected?.name ?? "";
  const from = params.get("from") ?? "";
  const to = params.get("to") ?? "";
  historyKeyRef.current = JSON.stringify([sourceId, name, from, to]);
  useEffect(() => {
    let active = true;
    request<{ choices: HistoryChoice[] }>("/api/ledger/history/catalog").then((body) => { if (active) { setChoices(body.choices); if (!body.choices.length) setLoading(false); } }).catch((reason: Error) => { if (active) { setError(reason.message); setLoading(false); } });
    return () => { active = false; };
  }, []);
  useEffect(() => {
    if (!sourceId || !name) return;
    let active = true;
    setLoading(true); setError(""); setData(null); setLoadingMore(false); setSeries("");
    olderController.current?.abort();
    const controller = new AbortController();
    const query = new URLSearchParams({ sourceId, name, limit: "30", offset: "0", ...(from ? { from } : {}), ...(to ? { to } : {}) });
    request<HistoryBody>(`/api/ledger/history?${query}`, { signal: controller.signal }).then((body) => { if (active) setData(body); }).catch((reason: Error) => { if (active && !controller.signal.aborted) setError(reason.message); }).finally(() => { if (active) setLoading(false); });
    return () => { active = false; controller.abort(); olderController.current?.abort(); };
  }, [sourceId, name, from, to]);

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
    for (const [key, value] of Object.entries(changes)) { if (value) next.set(key, value); else next.delete(key); }
    setParams(next);
  }
  const points = data?.points ?? [];
  const shown = points.filter((point) => !onlyChanges || point.baseline || point.current || point.changes.length > 0).slice().reverse();
  const seriesOptions = [...new Map(points.flatMap((point) => point.rows.map((row) => [seriesKey(row), "product" in row ? [row.tier, row.metric, row.condition, row.unit, row.currency].filter(Boolean).join(" / ") : "名次（数值越小越靠前）"] as const))).entries()];
  const activeSeries = seriesOptions.some(([key]) => key === series) ? series : seriesOptions[0]?.[0] ?? "";
  return <InsightLayout title="模型与套餐的历史时间线" intro="回看每次成功采集时的报价、额度和排名。下架的条目也保留在历史中。">
      <section className="insight-panel"><div className="insight-controls history-controls"><label>模型 / 套餐 / 榜单<select aria-label="模型 / 套餐 / 榜单" value={selected ? choiceKey(selected) : ""} onChange={(event) => { const choice = choices.find((item) => choiceKey(item) === event.target.value); if (choice) changeParams({ sourceId: choice.sourceId, name: choice.name }); }}><option value="" disabled>请选择已记录的条目</option>{choices.map((choice) => <option key={choiceKey(choice)} value={choiceKey(choice)}>{choice.vendor} / {choice.name} / {choice.sourceLabel}</option>)}</select></label><label>开始日期<input aria-label="开始日期" type="date" value={from} onChange={(event) => changeParams({ from: event.target.value })} /></label><label>结束日期<input aria-label="结束日期" type="date" value={to} onChange={(event) => changeParams({ to: event.target.value })} /></label><button type="button" className="secondary-button" onClick={() => changeParams({ from: "", to: "" })}>全部时间</button></div><p className="insight-muted">日期按北京时间筛选，表示系统采集时间；官网实际生效日期以原文为准。</p></section>
    {error ? <p className="insight-error" role="alert">{error}</p> : null}
    {loading ? <p className="insight-empty" role="status">正在读取历史记录…</p> : !points.length && !error ? <p className="insight-empty">{choices.length ? "所选日期内没有记录，可扩大日期范围。" : <>还没有模型或套餐记录。<Link to="/collect">去采集建立第一份快照</Link>。</>}</p> : null}
    {data && points.length > 0 ? <>
      <section className="insight-panel"><div className="insight-section-head"><h2>{data.name}</h2><a href={data.source.page} target="_blank" rel="noreferrer">{data.source.vendor} {data.source.label} · 官网</a></div><label className="insight-wide-label">趋势计价项<select aria-label="趋势计价项" value={activeSeries} onChange={(event) => setSeries(event.target.value)}>{seriesOptions.map(([key, label]) => <option key={key} value={key}>{label}</option>)}</select></label><HistoryChart points={points} series={activeSeries} /><p className="insight-muted">当前已加载 {fullTime(points[0]?.observedAt ?? "")} 至 {fullTime(points.at(-1)?.observedAt ?? "")} · 只连接相同档位、条件、计价项、单位和币种的记录；中途缺失的报价不连线。榜单按各自口径查看。</p></section>
      <div className="insight-section-head timeline-heading"><h2>{points.length} / {data.total} 次采集记录已加载</h2><label><input type="checkbox" checked={onlyChanges} onChange={(event) => setOnlyChanges(event.target.checked)} /> 仅显示首次记录、变化和最新快照</label></div>
      <ol className="history-timeline">{shown.map((point) => <li key={point.id}><div className="timeline-date"><time>{fullTime(point.observedAt)}</time><span>{point.current ? "当前快照" : point.baseline ? "首次记录" : "历史快照"}</span>{!point.observedAt && point.archivedAt ? <small>归档于 {fullTime(point.archivedAt)}</small> : null}</div><article className="insight-panel timeline-record"><h3>{point.baseline ? "建立记录基线" : point.rows.length === 0 ? "该条目已不在本次来源记录中" : point.changes.length ? `${point.changes.length} 处变化` : "本次记录没有字段变化"}</h3>{point.changes.length ? <ul className="history-changes">{point.changes.map((change, index) => <li key={index}><strong>{change.label}</strong><span>{change.field === "row" ? change.newValue : `${change.field}：${change.oldValue || "空"} → ${change.newValue || "空"}`}</span></li>)}</ul> : null}<details open={point.current || shown.length === 1}><summary>查看当时的字段与原文（{point.rows.length} 行）</summary><SnapshotRows point={point} /></details></article></li>)}</ol>
      {data.hasMore ? <button type="button" className="secondary-button" disabled={loadingMore} onClick={() => void loadEarlier()}>{loadingMore ? "正在读取更早记录…" : "加载更早的 30 次记录"}</button> : null}
    </> : null}
  </InsightLayout>;
}

function SnapshotRows({ point }: { point: HistoryPoint }) {
  return <div className="snapshot-rows">{point.rows.length === 0 ? <p className="insight-muted">本次完整快照中没有这项记录；之前的原文仍保留在较早快照中。</p> : point.rows.map((row, index) => <section key={index} className="snapshot-row">{"product" in row ? <><h4>{row.tier} / {row.metric} / {row.price} {row.unit}</h4><p>{row.condition || "适用条件未注明"}</p>{row.quota || row.reset ? <p>额度：{row.quota || "未注明"}；重置：{row.reset || "未注明"}</p> : null}</> : <><h4>第 {row.rank} 名 / 分数 {row.score}</h4><p>榜单日期：{row.boardDate || "未注明"}；票数：{row.votes || "未注明"}</p></>}<pre>{row.excerpt}</pre></section>)}</div>;
}

function HistoryChart({ points, series }: { points: HistoryPoint[]; series: string }) {
  const samples = points.map((point) => {
    const row = point.rows.find((item) => seriesKey(item) === series);
    const value = row ? "product" in row ? row.amount : row.rank : null;
    return { point, value: value !== null && Number.isFinite(value) ? value : null };
  });
  const values = samples.flatMap((sample) => sample.value === null ? [] : [sample.value]);
  if (!values.length) return <p className="insight-empty">这个计价项没有可绘制的数字，可在下方查看原文。</p>;
  const min = Math.min(...values), max = Math.max(...values), span = max - min || Math.max(1, max * .1);
  const dated = samples.map((sample) => Date.parse(sample.point.observedAt));
  const allDated = dated.every(Number.isFinite);
  const tmin = allDated ? Math.min(...dated) : 0, tmax = allDated ? Math.max(...dated) : 0;
  const coordinates = samples.map((sample, index) => ({ x: samples.length === 1 ? 430 : 76 + (allDated && tmax > tmin ? (dated[index] - tmin) / (tmax - tmin) : index / (samples.length - 1)) * 700, y: sample.value === null ? null : max === min ? 115 : 180 - (sample.value - min) / span * 125 }));
  return <figure className="history-chart"><svg viewBox="0 0 850 235" role="img" aria-label={`历史趋势，${values.length} 个有效记录，最低 ${min}，最高 ${max}`}><line x1="76" y1="190" x2="790" y2="190" stroke="#dce1e8" /><line x1="76" y1="40" x2="76" y2="190" stroke="#dce1e8" /><text x="62" y={max === min ? 118 : 58} textAnchor="end">{max.toLocaleString()}</text>{max !== min ? <text x="62" y="183" textAnchor="end">{min.toLocaleString()}</text> : null}{coordinates.map((coordinate, index) => coordinate.y === null ? null : <g key={samples[index].point.id}>{index > 0 && coordinates[index - 1].y !== null ? <line x1={coordinates[index - 1].x} y1={coordinates[index - 1].y!} x2={coordinate.x} y2={coordinate.y} stroke="#155eef" strokeWidth="2.5" /> : null}<circle cx={coordinate.x} cy={coordinate.y} r="4" fill="#155eef"><title>{fullTime(samples[index].point.observedAt)}：{samples[index].value}</title></circle></g>)}<text x="76" y="220">{fullTime(samples[0].point.observedAt).split(" ")[0]}</text><text x="790" y="220" textAnchor="end">{fullTime(samples.at(-1)!.point.observedAt).split(" ")[0]}</text></svg><figcaption>已记录 {values.length} 个数值；最低 {min.toLocaleString()}，最高 {max.toLocaleString()}。</figcaption></figure>;
}
