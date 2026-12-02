import { useEffect, useState, type FormEvent } from "react";
import { Link, useParams } from "react-router-dom";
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

  return <InsightLayout title={detail?.model.name ?? (loading ? "正在打开模型档案" : "模型档案未找到")} intro={detail ? `${detail.model.vendor} · 最近记录于 ${fullTime(detail.model.lastSeenAt)}` : "查看模型关联的官网数据与来源证据。"}>
    <p className="model-backlink"><Link to="/models">返回模型档案</Link>{detail ? <> · <Link to={`/ask?modelId=${encodeURIComponent(detail.model.id)}`}>询问这个模型的历史变化</Link></> : null}</p>
    {error ? <p className="insight-error" role="alert">{error}</p> : null}
    {notice ? <p className="insight-notice" role="status">{notice}</p> : null}
    {loading ? <p className="insight-empty" role="status">正在读取档案和来源证据…</p> : null}
    {detail ? <>
      <section className="insight-panel model-identity">
        <div className="model-identity-copy"><span className="model-vendor">{detail.model.vendor}</span><h2>{detail.model.name}</h2><p>同一档案内的数据按名称和已登记别名检索。具体版本不会自动合并。</p></div>
        <div className="model-counts model-counts-large"><span><b>{detail.model.priceCount}</b> 条报价</span><span><b>{detail.model.rankCount}</b> 条榜单记录</span><span><b>{detail.model.eventCount}</b> 条发布动态</span></div>
      </section>
      <section className="insight-panel alias-panel">
        <div className="insight-section-head"><div><h2>档案别名</h2><p className="insight-muted">添加确认为同一模型的其他写法；移除别名不会删除历史记录。</p></div></div>
        <ul className="alias-list">{detail.aliases.map((value) => <li key={value}><span>{value}</span><button type="button" className="insight-text-button" disabled={Boolean(busy)} onClick={() => void removeAlias(value)}>{busy === value ? "正在移除" : "移除别名"}</button></li>)}{detail.aliases.length === 0 ? <li className="insight-muted">当前没有登记别名。</li> : null}</ul>
        <form className="alias-form" onSubmit={(event) => void addAlias(event)}><label>添加别名<input value={alias} onChange={(event) => setAlias(event.target.value)} placeholder="输入另一种模型名称" /></label><button type="submit" className="insight-primary" disabled={!alias.trim() || Boolean(busy)}>{busy && busy === alias.trim() ? "正在添加" : "添加别名"}</button></form>
      </section>
      <section className="model-section" aria-labelledby="model-prices"><div className="insight-section-head"><h2 id="model-prices">官网报价 <span className="section-count">{detail.prices.length}</span></h2></div>{detail.prices.length ? <div className="evidence-list">{detail.prices.map((row) => <PriceEvidence key={row.id} row={row} />)}</div> : <p className="insight-empty">档案里还没有报价记录。</p>}</section>
      <section className="model-section" aria-labelledby="model-ranks"><div className="insight-section-head"><h2 id="model-ranks">榜单记录 <span className="section-count">{detail.ranks.length}</span></h2></div>{detail.ranks.length ? <div className="evidence-list">{detail.ranks.map((row) => <div key={row.id}><RankEvidence row={row} /><p className="model-history-link"><HistoryLink sourceId={row.sourceId} name={row.model}>查看此来源的历史时间线</HistoryLink></p></div>)}</div> : <p className="insight-empty">档案里还没有榜单记录。</p>}</section>
      <section className="model-section" aria-labelledby="model-history"><div className="insight-section-head"><h2 id="model-history">历史入口 <span className="section-count">{detail.history.length}</span></h2><Link to="/history">查看完整历史时间线</Link></div>{detail.history.length ? <ul className="history-entry-list">{detail.history.map((entry) => <li key={`${entry.sourceId}-${entry.name}-${entry.column}`}><span><b>{entry.name}</b><small>{entry.sourceLabel} · {entry.column === "price" ? "报价" : "榜单"}</small></span><HistoryLink sourceId={entry.sourceId} name={entry.name}>打开时间线</HistoryLink></li>)}</ul> : <p className="insight-empty">还没有可打开的历史序列。</p>}</section>
      <section className="model-section" aria-labelledby="model-events"><div className="insight-section-head"><h2 id="model-events">发布动态 <span className="section-count">{detail.events.length}</span></h2><Link to={`/library?vendor=${encodeURIComponent(detail.model.vendor)}`}>在事件库查看</Link></div>{detail.events.length ? <div className="evidence-list">{detail.events.map((row) => <ArchiveEventEvidence key={row.archiveId} row={row} />)}</div> : <p className="insight-empty">档案里还没有发布动态。</p>}</section>
    </> : null}
  </InsightLayout>;
}
