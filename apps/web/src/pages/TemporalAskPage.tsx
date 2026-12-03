import { useEffect, useRef, useState, type FormEvent } from "react";
import { Link, useSearchParams } from "react-router-dom";
import { shanghaiDate, type SelectedEvidence, type TemporalAnswer, type TemporalEntity, type TemporalIndexStatus, type TemporalResult } from "@followup/core";
import { request } from "../api";
import { InsightLayout, fullTime } from "../components/InsightLayout";
import "../temporal.css";

interface Status { index: TemporalIndexStatus; generationConfigured: boolean; models: TemporalEntity[]; demoData: boolean }
const labels = { price: "价格变化", limits: "调用限制与适用条件", updates: "发布与更新" };
const roles = { baseline: "变化前", end: "状态依据", change: "变化记录", context: "相关原文", scheduled: "未来安排" };

export function TemporalAskPage() {
  const [params] = useSearchParams();
  const [status, setStatus] = useState<Status | null>(null);
  const [modelId, setModelId] = useState(params.get("modelId") || "");
  const [query, setQuery] = useState("这段时间的输入价格和调用限制有哪些变化，哪些已经生效？");
  const [from, setFrom] = useState(shanghaiDate(new Date(Date.now() - 13 * 86_400_000)));
  const [to, setTo] = useState(shanghaiDate(new Date()));
  const [stateAt, setStateAt] = useState("");
  const [basis, setBasis] = useState<"observed" | "published" | "valid">("observed");
  const [result, setResult] = useState<TemporalResult | null>(null);
  const [selected, setSelected] = useState<string>("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const controller = useRef<AbortController | null>(null);
  const sequence = useRef(0);
  const dialog = useRef<HTMLDialogElement>(null);
  const resultRegion = useRef<HTMLDivElement>(null);
  const answerId = params.get("answer") || "";

  useEffect(() => {
    const abort = new AbortController();
    request<Status>("/api/ledger/temporal/status", { signal: abort.signal }).then(setStatus).catch((e: Error) => { if (!abort.signal.aborted) setError(e.message); });
    return () => abort.abort();
  }, []);
  useEffect(() => {
    controller.current?.abort(); sequence.current++;
    if (!answerId) return;
    const abort = new AbortController(); controller.current = abort;
    setBusy(true); setError(""); setResult(null);
    request<TemporalAnswer>(`/api/ledger/temporal/answers/${encodeURIComponent(answerId)}`, { signal: abort.signal }).then((answer) => {
      if (abort.signal.aborted) return;
      setResult(answer); setSelected(answer.evidence[0]?.id || "");
      setModelId(answer.plan.entity.id); setQuery(answer.plan.query); setFrom(answer.plan.from); setTo(answer.plan.to); setStateAt(answer.plan.stateAt); setBasis(answer.plan.timeBasis);
    }).catch((e: Error) => { if (!abort.signal.aborted) setError(e.message); }).finally(() => { if (!abort.signal.aborted) setBusy(false); });
    return () => abort.abort();
  }, [answerId]);
  useEffect(() => () => { controller.current?.abort(); sequence.current++; }, []);
  useEffect(() => { if (result) resultRegion.current?.focus(); }, [result]);

  async function ask(event: FormEvent) {
    event.preventDefault();
    controller.current?.abort();
    const abort = new AbortController(); controller.current = abort;
    const ticket = ++sequence.current;
    setBusy(true); setError(""); setResult(null); setSelected(""); dialog.current?.close();
    try {
      const data = await request<TemporalResult>("/api/ledger/temporal/ask", { method: "POST", signal: abort.signal, body: JSON.stringify({ query, modelId: modelId || undefined, from, to, stateAt: stateAt || to, timeBasis: basis }) });
      if (abort.signal.aborted || ticket !== sequence.current) return;
      setResult(data);
      if ("evidence" in data) setSelected(data.evidence[0]?.id || "");
    } catch (e) { if (!abort.signal.aborted && ticket === sequence.current) setError(e instanceof Error ? e.message : "这次问答没有完成。"); }
    finally { if (ticket === sequence.current) setBusy(false); }
  }
  function cancel() { controller.current?.abort(); sequence.current++; setBusy(false); }
  function openEvidence(id: string) { setSelected(id); if (window.innerWidth < 1100) dialog.current?.showModal(); }
  const answer = result && "evidence" in result ? result : null;
  const evidence = answer?.evidence.find((e) => e.id === selected) ?? null;
  const quoted = answer?.claims.flatMap((c) => c.quotes.filter((q) => q.evidenceId === selected).map((q) => q.quote)) ?? [];
  const indexOf = (id: string) => (answer?.evidence.findIndex((e) => e.id === id) ?? -1) + 1;
  const cite = (id: string) => <button type="button" className="temporal-cite" key={id} onClick={() => openEvidence(id)} aria-pressed={selected === id} aria-label={`查看证据 ${indexOf(id)}`}>[{indexOf(id)}]</button>;

  return <div className="temporal-page"><InsightLayout title="历史问答" intro="把分散在不同文档和时期的信息放在一起，查看变化、条件与原文依据。">
    {status?.demoData ? <p className="temporal-notice">当前使用独立的虚构演示数据。model-a、价格、限制与日期均为测试场景，不代表厂商事实。</p> : null}
    {status && !status.generationConfigured ? <p className="temporal-notice">生成模型尚未配置。本次查询可返回历史事实和原文。</p> : null}
    <form id="temporal-question" className="temporal-question" onSubmit={(event) => void ask(event)}>
      <label htmlFor="temporal-query">想了解什么历史变化？</label>
      <textarea id="temporal-query" maxLength={800} value={query} onChange={(event) => setQuery(event.target.value)} rows={2} required />
      <details className="temporal-examples"><summary>问题示例</summary>
        <div>{["这段时间的输入价格和调用限制有哪些变化，哪些已经生效？", "这段时间有哪些发布和功能更新？", "指定日期记录的输入价格是多少？"].map((text) => <button type="button" key={text} onClick={() => setQuery(text)}>{text}</button>)}</div>
      </details>
      <div className="temporal-filters">
        <label>模型<select id="temporal-model" aria-label="选择模型" value={modelId} onChange={(e) => setModelId(e.target.value)}><option value="">从问题识别／选择模型</option>{status?.models.map((m) => <option key={m.id} value={m.id}>{m.vendor} · {m.name}</option>)}</select></label>
        <label>开始日期<input type="date" value={from} onChange={(e) => setFrom(e.target.value)} required /></label>
        <label>结束日期<input type="date" value={to} min={from} onChange={(e) => setTo(e.target.value)} required /></label>
      </div>
      <details className="temporal-advanced"><summary>状态日期与时间依据</summary>
        <div className="temporal-filters">
          <div>
            <label>查看哪天的状态<input type="date" value={stateAt} min={from} max={to} aria-describedby="temporal-state-help" onChange={(e) => setStateAt(e.target.value)} onInvalid={(event) => {
              const disclosure = event.currentTarget.closest("details");
              if (disclosure) disclosure.open = true;
            }} /></label>
            <small id="temporal-state-help">留空使用结束日期</small>
          </div>
          <label>时间依据<select value={basis} onChange={(e) => setBasis(e.target.value as typeof basis)}><option value="observed">按系统观测记录</option><option value="published">按公告发布日期</option><option value="valid">按原文明示的生效安排</option></select></label>
        </div>
        <p>日期按北京时间解释。用目前保存的资料回看历史，观测间隔与未知生效时间会在结果中说明。</p>
      </details>
      <div className="temporal-submit">
        <button className="insight-primary" type="submit" disabled={busy || !status?.index.units}>{busy ? "正在查找…" : status?.generationConfigured ? "查找并回答" : "查找历史证据"}</button>
        {busy ? <button type="button" className="secondary-button" onClick={cancel}>取消</button> : null}
        {status ? <span>已索引 {status.index.documents} 份文档，{status.index.observations} 条历史证据</span> : null}
      </div>
    </form>
    {error ? <p className="insight-error" role="alert">{error}</p> : null}
    <div className="temporal-workbench">
      <div className="temporal-analysis" ref={resultRegion} role="region" aria-label="查询结果" tabIndex={-1} aria-live="polite" aria-busy={busy}>
        {!status && !error ? <p className="insight-empty" role="status">正在读取历史证据索引…</p> : status && !status.index.units ? <section className="insight-panel"><h2>还没有可查询的历史资料</h2><p>先采集模型报价与官方动态，成功保存的记录会自动加入历史证据索引。</p><Link to="/collect">前往采集</Link></section> : null}
        {busy ? <p className="insight-empty" role="status">正在检索历史资料并生成带引用的回答，完成后会显示所用证据。</p> : null}
        {result?.status === "needs_clarification" ? <section className="insight-panel"><h2>先确定模型</h2><p>{result.message}</p><div className="temporal-choices">{result.candidates.map((m) => <button type="button" className="secondary-button" key={m.id} onClick={() => { setModelId(m.id); document.getElementById("temporal-model")?.focus(); }}>{m.vendor} · {m.name}</button>)}</div></section> : null}
        {!result && !busy && status?.index.units ? <section className="insight-panel temporal-welcome"><h2>选定模型与时期，查看多份资料中的变化</h2><p>可以同时询问价格、调用限制和更新安排。回答中的每项结论都能打开对应历史原文。</p></section> : null}
        {answer ? <>
          <section className="insight-panel temporal-answer">
            <div className="temporal-answer-head"><h2>{answer.generationStatus === "generated" ? "基于历史证据的回答" : answer.status === "insufficient" ? "没有足够的历史资料" : "已找到的事实与证据"}</h2><span>{answer.generationStatus === "generated" ? "模型已生成" : "未生成综合回答"}</span></div>
            <p className="temporal-plan">{answer.plan.entity.name} · {answer.plan.from} 至 {answer.plan.to}<br />状态日期 {answer.plan.stateAt}；{answer.plan.timeBasis === "observed" ? "按系统观测" : answer.plan.timeBasis === "published" ? "按公告发布日期" : "按原文生效依据"}</p>
            {answer.plan.topics.map((t) => <div key={t.id} className="temporal-topic"><h3>{t.label}</h3>{answer.claims.filter((c) => c.topic === t.id).map((claim, i) => <p key={i}>{claim.text} <span className="temporal-citations">{claim.evidenceIds.map(cite)}</span></p>)}{!answer.claims.some((c) => c.topic === t.id) ? <p className="insight-muted">{answer.evidence.some((e) => e.topics.includes(t.id)) ? "可先在下方查看检索事实与原文。" : "没有找到这一事项的可用资料。"}</p> : null}</div>)}
            {answer.coverage.missing.length ? <div className="temporal-notice"><strong>仍缺少的依据</strong><ul>{answer.coverage.missing.map((text) => <li key={text}>{text}</li>)}</ul></div> : null}
            <details className="temporal-notes"><summary>资料范围与观测间隔</summary><ul>{answer.warnings.map((text) => <li key={text}>{text}</li>)}</ul></details>
            <footer><span>{answer.coverage.documentCount} 份文档 · {answer.coverage.observationDays.length} 个观测日期</span><Link to={`/ask?answer=${answer.answerId}`}>打开保存的回答</Link></footer>
          </section>
          {answer.calculations.length ? <section className="insight-panel"><h2>同口径价格对照</h2><div className="insight-table-wrap"><table className="insight-table"><thead><tr><th>项目</th><th>前值</th><th>后值</th><th>变化</th><th>两端依据</th></tr></thead><tbody>{answer.calculations.map((c) => <tr key={c.id}><td>{c.label}<small className="temporal-unit">{c.currency}／{c.unit}</small></td><td>{c.before}</td><td>{c.after}</td><td>{c.delta > 0 ? "+" : ""}{c.delta}{c.percent !== null ? `（${c.percent > 0 ? "+" : ""}${c.percent}%）` : ""}</td><td>{c.evidenceIds.map(cite)}</td></tr>)}</tbody></table></div><p className="insight-muted">差额由程序计算；两端是引用中对应的观测，具体采集日期请打开依据查看。</p></section> : null}
          <section className="insight-panel"><h2>本次检索的历史证据</h2><ol className="temporal-evidence-list">{[...answer.evidence].sort((a, b) => a.observedAt.localeCompare(b.observedAt)).map((e) => <li key={e.id}><time>{fullTime(e.observedAt)}</time><button type="button" className={e.id === selected ? "selected" : ""} onClick={() => openEvidence(e.id)} aria-pressed={e.id === selected}><strong>[{indexOf(e.id)}] {e.title}</strong><span>{e.roles.map((r) => roles[r]).join("、")} · {e.topics.map((t) => labels[t]).join("、")}</span>{e.validFrom ? <small>原文明示生效日期 {e.validFrom}</small> : null}</button></li>)}</ol></section>
        </> : null}
      </div>
      <aside className="temporal-evidence-panel" aria-label="历史原文依据"><h2>原文依据</h2>{evidence ? <EvidenceBody evidence={evidence} quotes={quoted} /> : <p>点击回答引用或历史记录，在这里查看对应版本的原文。</p>}</aside>
    </div>
    <dialog className="temporal-evidence-dialog" ref={dialog} aria-labelledby="temporal-evidence-title"><div className="temporal-dialog-head"><h2 id="temporal-evidence-title">原文依据</h2><button type="button" className="secondary-button" onClick={() => dialog.current?.close()}>关闭</button></div>{evidence ? <EvidenceBody evidence={evidence} quotes={quoted} /> : null}</dialog>
  </InsightLayout></div>;
}

function EvidenceBody({ evidence: e, quotes }: { evidence: SelectedEvidence; quotes: string[] }) {
  let url = ""; try { const u = new URL(e.sourceUrl || e.url); if (u.protocol === "https:" || u.protocol === "http:") url = u.href; } catch { /* 没有原网页地址时仍可阅读历史片段。 */ }
  return <><h3>{e.title}</h3><dl><div><dt>来源</dt><dd>{e.vendor} · {e.sourceId}</dd></div><div><dt>观测</dt><dd>{fullTime(e.observedAt)}</dd></div><div><dt>发布</dt><dd>{e.publishedAt || "原文未注明"}</dd></div><div><dt>生效</dt><dd>{e.validFrom || "未发现明确的生效日期"}</dd></div><div><dt>版本</dt><dd>{e.versionId.slice(0, 12)}</dd></div></dl><p className="insight-muted">保存的原文片段</p><blockquote>{highlight(e.excerpt, quotes)}</blockquote>{e.price ? <p className="insight-muted">{e.price.tier} · {e.price.metric} · {e.price.currency}／{e.price.unit}<br />{e.price.condition}</p> : null}{url ? <a href={url} target="_blank" rel="noreferrer">打开来源网页（当前版本）</a> : null}<p className="insight-muted">此处展示所引用的历史记录，官网当前页面可能已更新。</p></>;
}
function highlight(text: string, quotes: string[]) {
  const quote = [...quotes].sort((a, b) => b.length - a.length).find((q) => text.includes(q));
  if (!quote) return text;
  const at = text.indexOf(quote);
  return <>{text.slice(0, at)}<mark>{quote}</mark>{text.slice(at + quote.length)}</>;
}
