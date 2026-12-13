import { QuoteCell } from "./QuoteEvidence";
import { Link } from "react-router-dom";
import { fullTime } from "./InsightLayout";
import type { ArchiveEvent } from "../insight-types";
import type { PriceView, RankView } from "../types";
import { eventTypeName } from "../types";

export function PriceEvidence({ row }: { row: PriceView }) {
  return <article className="evidence-record">
    <div className="evidence-record-head"><div><strong>{row.product}</strong>{row.tier ? <span>{row.tier}</span> : null}</div><b>{row.price}</b></div>
    <p>{[row.metric, row.unit, row.condition].filter(Boolean).join(" · ") || "计价条件未注明"}</p>
    {row.quota || row.reset ? <p>额度 {row.quota || "未注明"}；重置 {row.reset || "未注明"}</p> : null}
    {row.officialPrice && row.officialPrice !== row.price ? <p className="insight-muted">官网原价字段：{row.officialPrice}{row.officialCondition ? ` · ${row.officialCondition}` : ""}</p> : null}
    <div className="evidence-record-foot"><time>采集于 {fullTime(row.fetchedAt)}</time><a href={row.page} target="_blank" rel="noreferrer">打开官网价格页</a></div>
    <details><summary>查看原文摘录</summary><QuoteCell product={row.product} price={row} excerpt={row.excerpt} /></details>
  </article>;
}

export function RankEvidence({ row }: { row: RankView }) {
  return <article className="evidence-record">
    <div className="evidence-record-head"><div><strong>{row.model}</strong>{row.org ? <span>{row.org}</span> : null}</div><b>{row.rank > 0 ? `第 ${row.rank} 名` : row.score}</b></div>
    <p>{row.board}{row.boardDate ? ` · ${row.boardDate}` : ""} · {row.score}{row.votes ? ` · ${row.votes} 票` : ""}</p>
    <div className="evidence-record-foot"><time>采集于 {fullTime(row.fetchedAt)}</time><a href={row.page} target="_blank" rel="noreferrer">打开榜单原页</a></div>
    <details><summary>查看原文摘录</summary><pre>{row.excerpt}</pre></details>
  </article>;
}

export function ArchiveEventEvidence({ row }: { row: ArchiveEvent }) {
  return <article className="evidence-record archive-event-record">
    <div className="event-card-meta"><span>{row.vendor}</span><time>{row.date || "发布日期未注明"}</time><span className="insight-badge">{eventTypeName(row.type)}</span><span className={row.active ? "insight-badge accent" : "insight-badge"}>{row.active ? "当前收录" : "已滚出当前列表"}</span></div>
    <h3>{row.title}</h3>
    <p>{row.detail || row.brief || "展开原文摘录查看依据。"}</p>
    <div className="evidence-record-foot"><span>首次收录 {fullTime(row.firstSeenAt)} · 最近见于 {fullTime(row.lastSeenAt)}</span><a href={row.url} target="_blank" rel="noreferrer">打开发布原文</a></div>
    <details><summary>查看原文摘录</summary><pre>{row.excerpt}</pre></details>
  </article>;
}

export function HistoryLink({ sourceId, name, children }: { sourceId: string; name: string; children?: React.ReactNode }) {
  const query = new URLSearchParams({ sourceId, name });
  return <Link to={`/history?${query.toString()}`}>{children ?? "查看历史记录"}</Link>;
}
