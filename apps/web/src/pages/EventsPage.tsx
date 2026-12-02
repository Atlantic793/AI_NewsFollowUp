import { useEffect, useState } from "react";
import { Link } from "react-router-dom";
import { request } from "../api";
import { InsightLayout, fullTime } from "../components/InsightLayout";
import type { EventCard } from "../insight-types";
import { eventTypeName, type EventType, type SourceView } from "../types";

interface EventsBody { cards: EventCard[]; records: number; sources: SourceView[] }
export function EventsPage() {
  const [data, setData] = useState<EventsBody | null>(null);
  const [error, setError] = useState("");
  const [query, setQuery] = useState("");
  const [vendor, setVendor] = useState("");
  const [type, setType] = useState("");
  const [mergedOnly, setMergedOnly] = useState(false);
  const [limit, setLimit] = useState(30);
  useEffect(() => {
    let active = true;
    request<EventsBody>("/api/ledger/event-cards").then((body) => { if (active) setData(body); }).catch((reason: Error) => { if (active) setError(reason.message); });
    return () => { active = false; };
  }, []);
  const needle = query.trim().toLocaleLowerCase();
  const cards = (data?.cards ?? []).filter((card) => (!vendor || card.vendor === vendor) && (!type || card.types.includes(type as EventType)) && (!mergedOnly || new Set(card.sources.map((source) => source.sourceId)).size > 1) && (!needle || card.sources.some((source) => `${source.title} ${source.detail} ${source.brief} ${source.vendor}`.toLocaleLowerCase().includes(needle))));
  function resetLimit() { setLimit(30); }
  return <InsightLayout title="同一事件，一张卡片" intro="把官网新闻与更新说明中指向同一件事的记录放在一起，每条来源和原文都可以展开核对。">
      <section className="insight-panel"><div className="insight-controls event-controls"><label>搜索事件<input type="search" aria-label="搜索事件" placeholder="模型名、版本或关键词" value={query} onChange={(event) => { setQuery(event.target.value); resetLimit(); }} /></label><label>厂商<select aria-label="厂商" value={vendor} onChange={(event) => { setVendor(event.target.value); resetLimit(); }}><option value="">全部厂商</option>{[...new Set(data?.cards.map((card) => card.vendor) ?? [])].sort().map((name) => <option key={name}>{name}</option>)}</select></label><label>事件类型<select aria-label="事件类型" value={type} onChange={(event) => { setType(event.target.value); resetLimit(); }}><option value="">全部类型</option>{(["release", "news", "status", "incident", "cn_access"] as const).map((value) => <option key={value} value={value}>{eventTypeName(value)}</option>)}</select></label><label className="insight-check"><input type="checkbox" checked={mergedOnly} onChange={(event) => { setMergedOnly(event.target.checked); resetLimit(); }} /> 只看多来源事件</label></div><p className="insight-muted">{data ? `${data.records} 条官网记录，整理为 ${data.cards.length} 张卡片；当前显示 ${cards.length} 张。` : "正在整理事件…"} <Link to="/columns/event">查看原始动态表</Link> · <Link to="/library">打开可筛选事件库</Link></p><p className="insight-muted">仅在标题或明确事件标识足够一致时归并。不同模型版本、不同日期和不同事项分别保留。</p></section>
    {error ? <p className="insight-error" role="alert">{error}</p> : null}
    <div className="event-card-list">{cards.slice(0, limit).map((card) => {
      const sources = [...new Set(card.sources.map((row) => row.sourceId))];
      return <article key={card.id} className="insight-panel event-card"><div className="event-card-meta"><span>{card.vendor}</span><time>{card.date}{card.lastDate && card.lastDate !== card.date ? ` 至 ${card.lastDate}` : ""}</time>{card.types.map((kind) => <span key={kind} className="insight-badge">{eventTypeName(kind)}</span>)}{sources.length > 1 ? <span className="insight-badge accent">{sources.length} 个来源</span> : null}</div><h2>{card.title}</h2><p className="event-card-summary">{card.sources.find((row) => row.brief)?.brief || card.sources[0]?.detail || "展开来源查看原文。"}</p><p className="insight-muted">{card.reason} · {card.sources.length} 条原始记录</p><details className="event-sources"><summary>查看全部来源与原文</summary>{card.sources.map((row) => { const source = data?.sources.find((item) => item.id === row.sourceId); return <section key={`${row.sourceId}-${row.id}`} className="event-source"><div className="insight-section-head"><h3>{source?.label || row.sourceId}</h3><a href={row.url} target="_blank" rel="noreferrer">打开原页面</a></div><p><strong>{row.title}</strong></p><p>{row.detail}</p><p className="insight-muted">发布记录日期 {row.date} · 采集于 {fullTime(row.fetchedAt)}{source?.run && source.run.status !== "ok" ? "；最近采集未成功，当前为保留记录。" : ""}</p><pre>{row.excerpt}</pre></section>; })}</details></article>;
    })}</div>
    {data && !cards.length ? <p className="insight-empty">{data.records ? "没有符合筛选条件的事件，可更换关键词或关闭筛选。" : <>还没有官网动态。<Link to="/collect">去采集记录事件</Link>。</>}</p> : null}
    {cards.length > limit ? <button type="button" className="secondary-button" onClick={() => setLimit((value) => value + 30)}>再显示 30 张卡片</button> : null}
  </InsightLayout>;
}
