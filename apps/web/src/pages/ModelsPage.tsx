import { useEffect, useState } from "react";
import { Link } from "react-router-dom";
import { request } from "../api";
import { InsightLayout, fullTime } from "../components/InsightLayout";
import type { ModelSummary } from "../insight-types";

interface ModelsBody { models: ModelSummary[]; vendors: string[] }

export function ModelsPage() {
  const [query, setQuery] = useState("");
  const [vendor, setVendor] = useState("");
  const [body, setBody] = useState<ModelsBody | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");

  useEffect(() => {
    const controller = new AbortController();
    const timer = window.setTimeout(() => {
      setLoading(true);
      setError("");
      const params = new URLSearchParams();
      if (query.trim()) params.set("q", query.trim());
      if (vendor) params.set("vendor", vendor);
      request<ModelsBody>(`/api/ledger/models?${params}`, { signal: controller.signal })
        .then((result) => setBody(result))
        .catch((reason: Error) => { if (!controller.signal.aborted) setError(reason.message); })
        .finally(() => { if (!controller.signal.aborted) setLoading(false); });
    }, 180);
    return () => { window.clearTimeout(timer); controller.abort(); };
  }, [query, vendor]);

  return <InsightLayout title="模型档案" intro="把同一模型的不同写法收在一个档案里；每项报价、榜单与发布记录都能回到来源原文。">
    <section className="insight-panel model-filters">
      <label>搜索模型或别名<input type="search" value={query} onChange={(event) => setQuery(event.target.value)} placeholder="例如 Claude Sonnet、GPT-4.1" /></label>
      <label>厂商<select value={vendor} onChange={(event) => setVendor(event.target.value)}><option value="">全部厂商</option>{(body?.vendors ?? []).map((name) => <option key={name} value={name}>{name}</option>)}</select></label>
      <p className="insight-muted">别名只影响关联检索；不同模型版本保持独立档案。{body ? ` 当前找到 ${body.models.length} 个匹配档案。` : ""}</p>
    </section>
    {error ? <p className="insight-error" role="alert">{error}</p> : null}
    {loading && !body ? <p className="insight-empty" role="status">正在检索模型档案…</p> : null}
    {!loading && body && body.models.length === 0 ? <p className="insight-empty">没有匹配的模型档案。可试试模型的官网名称或清除筛选。</p> : null}
    <div className="model-list">
      {(body?.models ?? []).map((model) => <article key={model.id} className="insight-panel model-card">
        <div className="model-card-head"><div><span className="model-vendor">{model.vendor}</span><h2><Link to={`/models/${encodeURIComponent(model.id)}`}>{model.name}</Link></h2></div><span className="model-seen">最近记录<br /><strong>{fullTime(model.lastSeenAt)}</strong></span></div>
        {model.aliases.length ? <p className="model-aliases"><span>别名</span>{model.aliases.map((alias) => <em key={alias}>{alias}</em>)}</p> : <p className="model-aliases model-no-alias">尚未添加别名</p>}
        <div className="model-counts"><span><b>{model.priceCount}</b> 条报价</span><span><b>{model.rankCount}</b> 条榜单记录</span><span><b>{model.eventCount}</b> 条发布动态</span><Link to={`/models/${encodeURIComponent(model.id)}`}>打开档案</Link></div>
      </article>)}
    </div>
    {loading && body ? <p className="insight-muted" role="status">正在更新结果…</p> : null}
  </InsightLayout>;
}
