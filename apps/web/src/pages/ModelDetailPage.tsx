import { quoteUrl } from "../quote-link";
import { useEffect, useState, type FormEvent } from "react";
import { Link, useParams } from "react-router-dom";
import { apiMetric } from "@followup/core/cost";
import { request } from "../api";
import { ArchiveEventEvidence, HistoryLink, PriceEvidence, RankEvidence } from "../components/ModelEvidence";
import { InsightLayout, fullTime } from "../components/InsightLayout";
import type { ModelDetail } from "../insight-types";

export function ModelDetailPage() {
  const { id = "" } = useParams();
  const [detail, setDetail] = useState<ModelDetail | null>(null);
  const [loading, setLoading] = useState(true);
  const [alias, setAlias] = useState("");
  const [busy, setBusy] = useState("");
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const [refresh, setRefresh] = useState(0);

  useEffect(() => {
    const controller = new AbortController();
    setLoading(true);
    setError("");
    setDetail(null);
    request<ModelDetail>(`/api/ledger/models/${encodeURIComponent(id)}`, { signal: controller.signal })
      .then(setDetail)
      .catch((reason: Error) => { if (!controller.signal.aborted) setError(reason.message); })
      .finally(() => { if (!controller.signal.aborted) setLoading(false); });
    return () => controller.abort();
  }, [id, refresh]);

  async function addAlias(event: FormEvent) {
    event.preventDefault();
    const value = alias.trim();
    if (!value || !detail || busy) return;
    setError(""); setNotice(""); setBusy(value);
    try {
      await request(`/api/ledger/models/${encodeURIComponent(id)}/aliases`, { method: "POST", body: JSON.stringify({ alias: value }) });
      setAlias(""); setNotice(`已添加别名“${value}”。`); setRefresh((current) => current + 1);
    } catch (reason) { setError(reason instanceof Error ? reason.message : "别名没有添加。"); }
    finally { setBusy(""); }
  }

  async function removeAlias(value: string) {
    if (busy) return;
    setError(""); setNotice(""); setBusy(value);
    try {
      await request(`/api/ledger/models/${encodeURIComponent(id)}/aliases/${encodeURIComponent(value)}`, { method: "DELETE" });
      setNotice(`已移除别名“${value}”。`); setRefresh((current) => current + 1);
    } catch (reason) { setError(reason instanceof Error ? reason.message : "别名没有移除。"); }
    finally { setBusy(""); }
  }

  const api = detail?.prices.filter((row) => apiMetric(row) !== "other") ?? [];
  const price = api.find((row) => apiMetric(row) === "input" && /standard|标准/iu.test(row.tier)) ?? api.find((row) => apiMetric(row) === "input") ?? api[0] ?? detail?.prices[0];
  const history = detail?.history.find((item) => item.column === "price");
  const latest = detail?.events[0];
  return <InsightLayout title={detail?.model.name ?? (loading ? "正在打开模型档案" : "模型档案未找到")} intro={detail ? `${detail.model.vendor} · 最近记录于 ${fullTime(detail.model.lastSeenAt)}` : "查看模型关联的官网数据与来源证据。"}>
    <p className="model-backlink"><Link to="/models">返回模型档案</Link></p>
    {error ? <p className="insight-error" role="alert">{error}</p> : null}
    {notice ? <p className="insight-notice" role="status">{notice}</p> : null}
    {loading ? <p className="insight-empty" role="status">正在读取档案和来源证据…</p> : null}
    {detail ? <>
      <nav className="model-actions" aria-label="模型工具">
        <Link to={`/ask?modelId=${encodeURIComponent(detail.model.id)}`}>询问历史变化 →</Link>
        {price || history ? <Link to={price ? quoteUrl(price) : `/history?${new URLSearchParams({ sourceId: history!.sourceId, name: history!.name, compare: "1" })}`}>双日期报价对照</Link> : null}
        <Link to={price && api.length ? `/costs?${new URLSearchParams({ sourceId: price.sourceId, name: price.product, tier: price.tier })}` : "/costs"}>费用试算</Link>
      </nav>
      <section className="model-digest" aria-label="最近数据">
        <div><a href="#model-prices">采集报价 · {detail.prices.length} 项</a>
          {price ? <><strong>{price.price} <small>{price.unit}</small></strong><span>{[price.tier, price.metric, price.condition].filter(Boolean).join(" · ")}</span><time>{fullTime(price.fetchedAt)}</time></> : <span>暂无报价</span>}</div>
        <div><a href="#model-ranks">榜单 · {detail.ranks.length} 项</a>{detail.ranks[0] ? <><strong>第 {detail.ranks[0].rank} 名</strong><span>{detail.ranks[0].board} · 得分 {detail.ranks[0].score}</span></> : <span>暂无榜单记录</span>}</div>
        <div><a href="#model-events">发布动态 · {detail.events.length} 条</a>{latest ? <><strong>{latest.date || "未标日期"}</strong><span>{latest.title}</span></> : <span>尚无匹配动态</span>}</div>
      </section>
      <section className="model-section" aria-labelledby="model-prices"><div className="insight-section-head"><h2 id="model-prices">官网报价 <span className="section-count">{detail.prices.length}</span></h2></div>{detail.prices.length ? <div className="evidence-list">{detail.prices.map((row) => <PriceEvidence key={row.id} row={row} />)}</div> : <p className="insight-empty">档案里还没有报价记录。</p>}</section>
      <section className="model-section" aria-labelledby="model-ranks"><div className="insight-section-head"><h2 id="model-ranks">榜单记录 <span className="section-count">{detail.ranks.length}</span></h2></div>{detail.ranks.length ? <div className="evidence-list">{detail.ranks.map((row) => <div key={row.id}><RankEvidence row={row} /><p className="model-history-link"><HistoryLink sourceId={row.sourceId} name={row.model}>查看此来源的历史时间线</HistoryLink></p></div>)}</div> : <p className="insight-empty">档案里还没有榜单记录。</p>}</section>
      <section className="model-section" aria-labelledby="model-history"><div className="insight-section-head"><h2 id="model-history">历史入口 <span className="section-count">{detail.history.length}</span></h2><Link to="/history">查看完整历史时间线</Link></div>{detail.history.length ? <ul className="history-entry-list">{detail.history.map((entry) => <li key={`${entry.sourceId}-${entry.name}-${entry.column}`}><span><b>{entry.name}</b><small>{entry.sourceLabel} · {entry.column === "price" ? "报价" : "榜单"}</small></span><HistoryLink sourceId={entry.sourceId} name={entry.name}>打开时间线</HistoryLink></li>)}</ul> : <p className="insight-empty">还没有可打开的历史序列。</p>}</section>
      <section className="model-section" aria-labelledby="model-events"><div className="insight-section-head"><h2 id="model-events">发布动态 <span className="section-count">{detail.events.length}</span></h2><Link to={`/library?vendor=${encodeURIComponent(detail.model.vendor)}`}>在事件库查看</Link></div>{detail.events.length ? <div className="evidence-list">{detail.events.map((row) => <ArchiveEventEvidence key={row.archiveId} row={row} />)}</div> : <p className="insight-empty">档案里还没有发布动态。</p>}</section>
      <details className="insight-panel alias-panel"><summary>管理档案别名（{detail.aliases.length}）</summary>
        <div className="insight-section-head"><div><p className="insight-muted">添加确认为同一模型的其他写法；移除别名不会删除历史记录。</p></div></div>
        <ul className="alias-list">{detail.aliases.map((value) => <li key={value}><span>{value}</span><button type="button" className="insight-text-button" disabled={Boolean(busy)} onClick={() => void removeAlias(value)}>{busy === value ? "正在移除" : "移除别名"}</button></li>)}{detail.aliases.length === 0 ? <li className="insight-muted">当前没有登记别名。</li> : null}</ul>
        <form className="alias-form" onSubmit={(event) => void addAlias(event)}><label>添加别名<input value={alias} onChange={(event) => setAlias(event.target.value)} placeholder="输入另一种模型名称" /></label><button type="submit" className="insight-primary" disabled={!alias.trim() || Boolean(busy)}>{busy && busy === alias.trim() ? "正在添加" : "添加别名"}</button></form>
      </details>
    </> : null}
  </InsightLayout>;
}
