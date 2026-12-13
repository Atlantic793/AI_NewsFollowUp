import { useEffect, useRef, useState, type FormEvent } from "react";
import { Link, useLocation, useSearchParams } from "react-router-dom";
import { shanghaiDate } from "@followup/core/text";
import type { TemporalEntity, TemporalIndexStatus, TemporalPlan, TemporalPreview, TemporalResult } from "@followup/core";
import { request } from "../api";
import { InsightLayout } from "../components/InsightLayout";
import { AnswerRecords, DEMOS, DemoCases } from "../components/AnswerRecords";
import { TemporalResultView } from "../components/TemporalResultView";
import { ContrastExperiment } from "../components/ContrastExperiment";
import { fieldsOf, streamAsk, type AskFields } from "../temporal-api";
import "../temporal.css";
import "../ask-tools.css";

interface Status { index: TemporalIndexStatus; generationConfigured: boolean; models: TemporalEntity[]; demoData: boolean }
interface Archive { result: TemporalResult; favorite?: boolean; request?: AskFields }
const tabs = [["ask", "提问"], ["records", "问答记录"], ["demo", "演示模式"], ["compare", "检索对照实验"]];
const examples = ["这段时间的输入价格和调用限制有哪些变化，哪些已经生效？", "这段时间有哪些发布和功能更新？", "指定日期记录的输入价格是多少？"];

export function TemporalAskPage() {
  const [params] = useSearchParams();
  const location = useLocation();
  const demo = params.get("demo") || "";
  const answerId = params.get("answer") || "";
  const view = demo ? "demo" : answerId ? "records" : params.get("view") || "ask";
  return <div className="temporal-page"><InsightLayout title="历史问答" intro="把问题按时间拆开，核对每项结论使用的历史版本与原文。">
    <nav className="ask-navigation" aria-label="历史问答工具">{tabs.map(([key, title]) => <Link key={key}
      aria-current={view === key ? "page" : undefined} to={key === "ask" ? "/ask" : `/ask?view=${key}`}>{title}</Link>)}</nav>
    {demo || answerId ? <Replay key={demo || answerId} demo={demo} id={answerId} /> :
      view === "demo" ? <DemoCases /> : view === "records" ? <AnswerRecords /> :
        view === "compare" ? <ContrastExperiment /> : <QuestionDesk key={location.key} initial={location.state?.fields} />}
  </InsightLayout></div>;
}

function Replay({ demo, id }: { demo: string; id: string }) {
  const { state } = useLocation();
  const back = demo ? "/ask?view=demo" : `/ask?${state?.records || "view=records"}`;
  const [record, setRecord] = useState<Archive>();
  const [error, setError] = useState("");
  const [favorite, setFavorite] = useState(false);
  useEffect(() => {
    const controller = new AbortController();
    const endpoint = demo ? "demo/" + encodeURIComponent(demo) : "answers/" + encodeURIComponent(id) + "?view=record";
    request<Archive>("/api/ledger/temporal/" + endpoint, { signal: controller.signal })
      .then((item) => { if (!controller.signal.aborted) { setRecord(item); setFavorite(Boolean(item.favorite)); } })
      .catch((err: Error) => { if (!controller.signal.aborted) setError(err.message); });
    return () => controller.abort();
  }, [demo, id]);
  if (error) return <p role="alert" className="insight-error">{error} <Link to={back}>返回列表</Link></p>;
  if (!record) return <p role="status">正在读取保存的问答…</p>;
  const { result } = record;
  const fields = "plan" in result ? fieldsOf(result.plan) : record.request;
  return <>
    <div className="replay-heading">
      <div><span className="demo-label">{demo ? `只读演示 · ${demo}` : "历史记录"}</span>
        <span>{demo ? "回放评测存档，不调用在线模型" : "沿用保存时的原文和回答"}</span></div>
      <div><Link to={back}>返回列表</Link>
        <Link to={demo ? `/ask?prefill=${demo}` : "/ask"} state={demo ? undefined : { fields }}>填入问题</Link>{demo ? <Link to="/history?example=sol">跨日演示 →</Link> : null}</div>
    </div>
    <p className="question-recap">{fields?.query}</p>
    {result.status === "needs_clarification" ? <section className="insight-panel"><h2>先确定模型</h2><p>{result.message}</p>
      <div className="temporal-choices">{result.candidates.map((entity) =>
        <Link key={entity.id} to="/ask" state={{ fields: { ...fields, modelId: entity.id } }}>{entity.vendor} · {entity.name} →</Link>)}</div></section> :
      <TemporalResultView data={result} answer={result} busy={false} demo={Boolean(demo)} saved favorite={favorite} onFavorite={setFavorite} />}
  </>;
}

function QuestionDesk({ initial }: { initial?: AskFields }) {
  const [params] = useSearchParams();
  const prefill = params.get("prefill");
  const [status, setStatus] = useState<Status>();
  const [fields, setFields] = useState<AskFields>(() => initial ?? {
    query: params.get("query") || examples[0], modelId: params.get("modelId") || "",
    from: shanghaiDate(new Date(Date.now() - 13 * 86_400_000)), to: shanghaiDate(new Date()), stateAt: "", timeBasis: "observed",
  });
  const [filter, setFilter] = useState("");
  const [preview, setPreview] = useState<TemporalPreview>();
  const [plan, setPlan] = useState<TemporalPlan>();
  const [result, setResult] = useState<TemporalResult>();
  const [favorite, setFavorite] = useState(false);
  const [busy, setBusy] = useState(false);
  const [loading, setLoading] = useState(true);
  const [slow, setSlow] = useState(false);
  const [expanded, setExpanded] = useState(true);
  const [error, setError] = useState("");
  const [note, setNote] = useState("");
  const [firstMs, setFirstMs] = useState<number>();
  const [caseId, setCaseId] = useState("");
  const controller = useRef<AbortController | null>(null);
  const textarea = useRef<HTMLTextAreaElement>(null);
  const update = (value: Partial<AskFields>) => { setFields((current) => ({ ...current, ...value })); setCaseId(""); };
  useEffect(() => {
    const startup = new AbortController();
    const options = { signal: startup.signal };
    Promise.all([
      request<Status>("/api/ledger/temporal/status", options),
      prefill ? request<Archive>(`/api/ledger/temporal/demo/${encodeURIComponent(prefill)}`, options) : undefined,
    ]).then(([body, archive]) => {
      if (startup.signal.aborted) return;
      setStatus(body);
      const form = archive?.request ?? initial;
      if (form) {
        setFields(form);
        if (archive) setCaseId(prefill || "");
      }
    }).catch((err: Error) => { if (!startup.signal.aborted) setError(err.message); })
      .finally(() => { if (!startup.signal.aborted) setLoading(false); });
    return () => { startup.abort(); controller.current?.abort(); };
  }, [initial, prefill]);

  useEffect(() => {
    if (!busy) return;
    const timer = window.setTimeout(() => setSlow(true), 15000);
    return () => window.clearTimeout(timer);
  }, [busy]);

  async function ask(event: FormEvent) {
    event.preventDefault();
    controller.current?.abort();
    const abort = new AbortController();
    controller.current = abort;
    const started = performance.now();
    setBusy(true); setFavorite(false); setSlow(false); setNote(""); setError(""); setFirstMs(undefined);
    setPlan(undefined); setPreview(undefined); setResult(undefined); setExpanded(false);
    try {
      const response = await streamAsk(fields, abort.signal, (next) => {
        if (!abort.signal.aborted) setPlan(next);
      }, (next) => {
        if (abort.signal.aborted) return;
        setFirstMs(Math.round(performance.now() - started)); setPreview(next);
      });
      if (abort.signal.aborted) return;
      setResult(response);
      if (response.status === "needs_clarification") setExpanded(true);
    } catch (err) {
      if (abort.signal.aborted) return;
      setError(err instanceof Error ? err.message : "问答请求未完成。");
      setExpanded(true);
    } finally { if (!abort.signal.aborted) setBusy(false); }
  }

  function cancel() {
    controller.current?.abort(); setBusy(false);
    setNote(preview ? "已停止生成，可继续核对收到的证据。" : "已取消本次查询。");
  }
  function edit() {
    setExpanded(true);
    requestAnimationFrame(() => textarea.current?.focus());
  }

  const { from, to, stateAt, query, modelId, timeBasis } = fields;
  const answer = result && "evidence" in result ? result : undefined;
  const data = answer ?? preview;
  const modelMissing = Boolean(status && modelId && !status.models.some((m) => m.id === modelId));
  const search = filter.trim().toLowerCase();
  const models = status?.models.filter((model) => model.id === modelId || !search ||
    [model.vendor, model.name, ...model.aliases].join(" ").toLowerCase().includes(search)) ?? [];
  return <>
    {status?.demoData ? <p className="temporal-notice">当前使用独立的虚构演示数据。model-a、价格、限制与日期均为测试场景。</p> : null}
    {expanded ? <form id="temporal-question" className="temporal-question" onSubmit={(event) => void ask(event)}>
      <label htmlFor="temporal-query">想了解什么历史变化？</label>
      <textarea id="temporal-query" ref={textarea} maxLength={800} value={query} onChange={(event) => update({ query: event.target.value })} rows={2} required />
      <details className="temporal-examples"><summary>问题示例</summary><div>{examples.map((text) => <button type="button" key={text}
        onClick={() => update({ query: text })}>{text}</button>)}</div></details>
      <div className="temporal-filters">
        <div className="model-picker">
          <label>搜索模型<input type="search" placeholder="名称、别名或厂商" value={filter} onChange={(event) => setFilter(event.target.value)} /></label>
          <label>选择模型<select id="temporal-model" aria-label="选择模型" value={modelId || ""} onChange={(e) => update({ modelId: e.target.value })}>
            <option value="">从问题识别 / {models.length} 个可选</option>
            {modelMissing ? <option value={modelId}>当前库中无该模型</option> : null}
            {models.map((m) => <option key={m.id} value={m.id}>{m.vendor} · {m.name}</option>)}
          </select></label>
        </div>
        <label>开始日期<input type="date" value={from} onChange={(e) => update({ from: e.target.value })} required /></label>
        <label>结束日期<input type="date" value={to} min={from} onChange={(e) => update({ to: e.target.value })} required /></label>
      </div>
      <details className="temporal-advanced"><summary>状态日期与时间依据 · {stateAt || to} · {{ observed: "系统观测", published: "公告发布", valid: "明示生效" }[timeBasis]}</summary>
        <div className="temporal-filters">
          <label>查看哪天的状态<input type="date" value={stateAt || ""} min={from} max={to} onChange={(e) => update({ stateAt: e.target.value })}
            onInvalid={(e) => { const details = e.currentTarget.closest("details"); if (details) details.open = true; }} /><small>留空使用结束日期</small></label>
          <label>时间依据<select value={timeBasis} onChange={(e) => update({ timeBasis: e.target.value as typeof timeBasis })}>
            <option value="observed">按系统观测记录</option><option value="published">按公告发布日期</option><option value="valid">按原文明示的生效安排</option>
          </select></label>
        </div>
        <p>日期按北京时间解释，以填写的日期和时间依据提交。</p>
      </details>
      {modelMissing ? <p className="temporal-notice">当前库没有对应的模型档案。请重新选择，或<Link to="/ask?view=demo">回放演示</Link>。</p> : null}
      <div className="temporal-submit">
        <button className="insight-primary" type="submit" disabled={busy || loading || modelMissing || !status?.index.units || !query.trim()}>
          {status?.generationConfigured ? "查找并回答" : "查找历史证据"}</button>
        {status ? <span>{status.index.documents} 份文档 · {status.index.observations} 条观测{!status.generationConfigured ? " · 未配置生成模型，仅返回检索事实" : ""}</span> : null}
        {caseId ? <Link to={`/ask?demo=${caseId}`}>直接回放 {caseId}</Link> : null}
      </div>
    </form> : <div className="question-recap"><span>{plan?.query ?? query}</span>
      {!busy ? <button type="button" className="secondary-button" onClick={edit}>编辑问题</button> : null}</div>}
    {loading ? <p role="status">正在读取历史证据索引…</p> : null}
    {error ? <p className="insight-error" role="alert">{error}</p> : null}
    {note ? <p className="insight-notice" role="status">{note}</p> : null}
    <div role="region" aria-label="查询结果" tabIndex={-1}>
      {busy ? <div className="query-progress"><span role="status">{preview ? "已收到证据，等待模型生成…" : plan ? `已解析 ${plan.topics.length} 个事项，正在检索…` : "正在解析问题…"}</span>
        <button type="button" className="secondary-button" onClick={cancel}>取消</button>
        {slow && caseId ? <Link to={`/ask?demo=${caseId}`} onClick={cancel}>停止并回放同题存档</Link> : null}
      </div> : null}
      {firstMs !== undefined && data ? <p className="first-evidence">本次查询 · {data.evidence.length ? "首批证据" : "检索结果"} {firstMs} ms
        {answer ? answer.process?.attempts?.length ? ` · 生成与校验阶段 ${answer.durationMs} ms` : " · 未发起生成请求" : ""}</p> : null}
      {result?.status === "needs_clarification" ? <section className="insight-panel"><h2>先确定模型</h2><p>{result.message}</p>
        <div className="temporal-choices">{result.candidates.slice(0, 12).map((m) => <button type="button" className="secondary-button" key={m.id}
          onClick={() => { update({ modelId: m.id }); setFilter(""); setResult(undefined); document.getElementById("temporal-model")?.focus(); }}>{m.vendor} · {m.name}</button>)}</div>
        {result.candidates.length > 12 ? <p>其余候选可在上方搜索选择。</p> : null}</section> : null}
      {expanded && data ? <p className="question-recap">上次查询 · {data.plan.query}</p> : null}
      {data ? <TemporalResultView data={data} answer={answer} busy={busy} demo={false} saved={false} favorite={favorite} onFavorite={setFavorite} /> : null}
      {!data && !busy && !result && status ? <>
        {!status.index.units ? <p className="temporal-notice">当前库没有可查询的历史记录。<Link to="/collect">前往采集</Link>，或直接回放演示。</p> : null}
        <div className="quick-cases"><b>演示回放</b>{DEMOS.map((item) => <Link key={item.id} to={`/ask?demo=${item.id}`}>{item.title}</Link>)}</div>
      </> : null}
    </div>
  </>;
}
