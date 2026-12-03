import { useEffect, useRef, useState } from "react";
import { Link } from "react-router-dom";
import { request } from "../api";
import { LedgerDetail } from "../components/LedgerDetail";
import { retryNetworkFailures, startRun } from "../run";
import { COLUMN_TITLES, clock, duration, runNote, statusName, type Kind, type RunState, type SourceView } from "../types";

interface Reject { reason: string; excerpt: string }

const FILTERS: Array<{ id: Kind | "all"; label: string }> = [
  { id: "all", label: "全部" },
  { id: "price", label: COLUMN_TITLES.price },
  { id: "rank", label: COLUMN_TITLES.rank },
  { id: "hot", label: COLUMN_TITLES.hot },
  { id: "event", label: COLUMN_TITLES.event },
];

const NOT_COLLECTED = [
  "ChatGPT 定价页、help.openai.com：对程序返回 403，不绕过；Codex / ChatGPT 套餐改读 learn.chatgpt.com 的 Markdown。",
  "arena.ai 排行页：返回 403；改读 LMArena 在 Hugging Face 上发布的官方数据集。",
  "status.claude.com/api/：robots.txt 不允许，改读状态页 HTML。",
  "Kimi Code 会员套餐：官网没有静态价目页；GLM Coding Plan 文档里没有标价，只记额度。",
  "Kaggle 竞赛：官方 API 要凭据，没配就跳过。OpenRouter 等第三方聚合站不抓。",
  "阿里云没有单独的官方动态页；DeepSeek、月之暗面、智谱的文档里没有新闻稿和状态页，就不另编一页。",
  "Google、DeepSeek、月之暗面没有写明额度和重置的官方套餐页。GLM Coding Plan 只有额度，价格显示为未标价。",
  "GitHub 仍读 Trending，清洗时丢掉和模型、智能体无关的仓库。",
];

function bytes(value: number): string {
  if (value >= 1_000_000) return `${(value / 1_000_000).toFixed(1)} MB`;
  if (value >= 1_000) return `${Math.round(value / 1_000)} KB`;
  return `${value} B`;
}

export function CollectPage() {
  const [sources, setSources] = useState<SourceView[]>([]);
  const [run, setRun] = useState<RunState>({ state: "idle", done: 0, total: 0, current: "", error: "" });
  const [filter, setFilter] = useState<Kind | "all">("all");
  const [focus, setFocus] = useState("");
  const [rejects, setRejects] = useState<Reject[]>([]);
  const [error, setError] = useState("");
  const [onlyIssues, setOnlyIssues] = useState(false);
  const [starting, setStarting] = useState(false);
  const runningRef = useRef(false);
  const sourcesInFlight = useRef(false);
  const refreshQueued = useRef(false);
  const mounted = useRef(false);
  const detailDialog = useRef<HTMLDialogElement>(null);

  function load() {
    if (sourcesInFlight.current) { refreshQueued.current = true; return; }
    sourcesInFlight.current = true;
    request<{ sources: SourceView[]; run: RunState }>("/api/ledger/sources").then((body) => {
      if (!mounted.current) return;
      setSources(body.sources);
      setRun(body.run);
      runningRef.current = body.run.state === "running";
      setFocus((current) => current || body.sources[0]?.id || "");
    }).catch((reason: Error) => { if (mounted.current) setError(reason.message); }).finally(() => {
      sourcesInFlight.current = false;
      if (refreshQueued.current && mounted.current) { refreshQueued.current = false; load(); }
    });
  }

  useEffect(() => {
    mounted.current = true;
    load();
    const timer = window.setInterval(() => { if (!runningRef.current) load(); }, 30_000);
    return () => { mounted.current = false; window.clearInterval(timer); };
  }, []);

  useEffect(() => {
    if (run.state !== "running") return;
    let active = true;
    let timer: number | undefined;
    let controller: AbortController | undefined;
    let inFlight = false;
    runningRef.current = true;
    const poll = async () => {
      if (!active || inFlight) return;
      inFlight = true;
      controller = new AbortController();
      try {
        const body = await request<{ run: RunState }>("/api/ledger/run/status", { signal: controller.signal });
        if (!active) return;
        setRun(body.run);
        runningRef.current = body.run.state === "running";
        if (body.run.state !== "running") load();
      } catch (reason) {
        if (active && !controller.signal.aborted) setError(reason instanceof Error ? reason.message : "读取采集进度失败。");
      } finally {
        inFlight = false;
        if (active && runningRef.current) timer = window.setTimeout(() => void poll(), 1_800);
      }
    };
    void poll();
    return () => { active = false; window.clearTimeout(timer); controller?.abort(); };
  }, [run.state]);

  const current = sources.find((source) => source.id === focus) ?? null;
  const runKey = current?.run?.startedAt ?? "";
  useEffect(() => {
    if (!focus) return;
    const controller = new AbortController();
    setRejects([]);
    request<{ rejects: Reject[] }>(`/api/ledger/sources/${focus}/rejects`, { signal: controller.signal }).then((body) => {
      if (!controller.signal.aborted) setRejects(body.rejects);
    }).catch(() => { if (!controller.signal.aborted) setRejects([]); });
    return () => controller.abort();
  }, [focus, runKey]);

  async function start(ids?: string[], retry = false) {
    setError("");
    setStarting(true);
    try {
      if (retry) await retryNetworkFailures();
      else await startRun(ids);
      load();
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : "没有开始。");
    } finally {
      setStarting(false);
    }
  }

  async function toggle(source: SourceView) {
    setError("");
    try {
      await request(`/api/ledger/sources/${source.id}`, { method: "POST", body: JSON.stringify({ enabled: !source.enabled }) });
      load();
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : "来源开关没有更新。");
    }
  }

  const visible = sources.filter((source) => (filter === "all" || source.column === filter) && (!onlyIssues || (source.run && source.run.status !== "ok")));
  const count = (status: string) => sources.filter((source) => source.run?.status === status).length;
  const running = run.state === "running" || starting;
  const retryCount = sources.filter((source) => source.enabled && source.retryable).length;

  return (
    <div className="desk ledger-desk">
      <header className="desk-top">
        <Link className="desk-back" to="/" aria-label="回到首页">←</Link>
        <h1 className="desk-title">采集</h1>
        <span className="desk-status">
          {running ? `正在跑 ${run.done}/${run.total}${run.current ? ` · ${run.current}` : ""}` : `入库 ${count("ok")} · 没抽出 ${count("没抽出")} · 跳过 ${count("skipped")} · 失败 ${count("failed")}`}
        </span>
        <div className="desk-top-gap" />
        <Link className="desk-shortcut" to="/digests">查看简报</Link>
        <button className="secondary-button" type="button" disabled={running || retryCount === 0} onClick={() => void start(undefined, true)}>只重试网络失败（{retryCount}）</button>
        <button className="desk-go" type="button" disabled={running} onClick={() => void start()}>再跑一轮</button>
      </header>
      {error || run.error ? <p className="ledger-error" role="alert">{error || run.error}</p> : null}
      <div className="desk-body">
        <aside className="desk-side" style={{ width: 170 }}>
          <label className="ledger-source-select">栏目
            <select value={filter} onChange={(event) => setFilter(event.target.value as Kind | "all")}>
              {FILTERS.map((item) => <option key={item.id} value={item.id}>{item.label}</option>)}
            </select>
          </label>
          <div className="archive">
            <h2>栏目</h2>
            {FILTERS.map((item) => (
              <button key={item.id} className={filter === item.id ? "archive-row on" : "archive-row"} type="button" aria-pressed={filter === item.id} onClick={() => setFilter(item.id)}>
                <span>{item.label}</span>
                <em>{sources.filter((source) => item.id === "all" || source.column === item.id).length}</em>
              </button>
            ))}
          </div>
        </aside>
        <div className="desk-split" />
        <main id="main-content" tabIndex={-1} className="desk-main ledger-main">
          <div className="ledger-sheet">
            <div className="ledger-tools">
              <label><input type="checkbox" checked={onlyIssues} onChange={(event) => setOnlyIssues(event.target.checked)} />只看异常来源</label>
              <span className="ledger-count">{run.startedAt ? `${run.state === "running" ? "本轮开始" : "上一轮开始"} ${clock(run.startedAt)} · ${run.state === "running" ? "采集中" : `耗时 ${duration(run.durationMs)}`}` : "尚未从本次服务启动后发起采集"}</span>
            </div>
            <p className="ledger-caption" id="collect-table-hint">选择来源查看采集详情。表格较宽时可横向滚动。</p>
            <div className="ledger-table-scroll" role="region" aria-label="来源采集结果" aria-describedby="collect-table-hint" tabIndex={0}>
            <table className="collect-table">
              <thead>
                <tr><th>来源</th><th>结果</th><th>最后成功</th><th>最近尝试</th><th>耗时</th><th>抓取</th><th>抽取</th><th>清洗后</th><th>丢弃</th><th>入库</th><th>变化</th></tr>
              </thead>
              <tbody>
                {visible.map((source) => {
                  const last = source.run;
                  return (
                    <tr key={source.id} className={source.id === current?.id ? "on" : ""} onClick={(event) => {
                      event.currentTarget.querySelector("button")?.focus({ preventScroll: true });
                      setFocus(source.id);
                      detailDialog.current?.showModal();
                    }}>
                      <td><button type="button" className="source-name collect-source-button" aria-label={`查看 ${source.vendor} ${source.label} 的采集详情`}><b>{source.vendor}</b>{source.label}</button></td>
                      <td className={last && last.status !== "ok" ? "bad" : ""}>{statusName(last, source.enabled)}</td>
                      <td className="num">{clock(source.lastSuccessAt)}</td>
                      <td className="num">{last ? clock(last.startedAt) : "—"}</td>
                      <td className="num">{duration(last?.durationMs)}</td>
                      <td className="num">{last?.httpStatus ? `${last.httpStatus} · ${bytes(last.bytes)}` : "—"}</td>
                      <td className="num">{last ? last.extracted : "—"}</td>
                      <td className="num">{last ? last.cleaned : "—"}</td>
                      <td className="num">{last ? last.rejected : "—"}</td>
                      <td className="num">{last ? last.stored : "—"}</td>
                      <td className="num">{last ? last.changed : "—"}</td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
            </div>
            {onlyIssues && visible.length === 0 ? <p className="ledger-empty">当前栏目没有已记录的异常来源。</p> : null}
            <div className="collect-skip">
              <h3>不抓的页面</h3>
              <ul>{NOT_COLLECTED.map((line) => <li key={line}>{line}</li>)}</ul>
            </div>
          </div>
        </main>
        <div className="desk-split" />
        <LedgerDetail title="来源采集详情" width={400} dialog={detailDialog}>
            {current ? (
              <>
                <p className="excerpt-title">{current.vendor} · {current.label}</p>
                <p>最后成功：{clock(current.lastSuccessAt)} · 最近耗时：{duration(current.run?.durationMs)}</p>
                {current.retryable ? <p className="collect-why">暂时连接失败，可通过“只重试网络失败”重跑。</p> : null}
                <a href={current.page} target="_blank" rel="noreferrer">{current.page}</a>
                {current.url !== current.page ? <p className="collect-url">实际抓取：{current.url}</p> : null}
                <ol className="steps">
                  <li><b>抓取</b><span>{current.run?.httpStatus ? `HTTP ${current.run.httpStatus}，${bytes(current.run.bytes)}，原始响应已存盘` : "—"}</span></li>
                  <li><b>抽取</b><span>{current.run ? `按这一页的解析规则抽出 ${current.run.extracted} 条` : "—"}</span></li>
                  <li><b>清洗</b><span>{current.run ? `留下 ${current.run.cleaned} 条，丢掉 ${current.run.rejected} 条` : "—"}</span></li>
                  <li><b>入库</b><span>{current.run ? `${current.run.stored} 行，和上一轮比 ${current.run.changed} 处变化` : "—"}</span></li>
                  <li><b>模型</b><span>{current.run ? `候选 ${current.run.llmDrafts}，留下 ${current.run.llmKept}，核对丢掉 ${current.run.llmDropped}` : "—"}</span></li>
                </ol>
                {current.run?.error ? <p className="collect-why">{statusName(current.run, current.enabled)}：{runNote(current.run.status, current.run.error)}</p> : null}
                {current.run && Object.keys(current.run.reasons).length > 0 ? (
                  <div className="reasons">
                    <h3>丢弃原因</h3>
                    {Object.entries(current.run.reasons).sort((left, right) => right[1] - left[1]).map(([reason, total]) => (
                      <details key={reason}>
                        <summary><span>{reason}</span><em>{total}</em></summary>
                        {rejects.filter((item) => item.reason === reason).map((item, index) => <pre key={index}>{item.excerpt}</pre>)}
                      </details>
                    ))}
                  </div>
                ) : null}
                <div className="collect-actions">
                  <button type="button" disabled={running} onClick={() => void start([current.id])}>只跑这一页</button>
                  <button type="button" onClick={() => void toggle(current)}>{current.enabled ? "停用" : "启用"}</button>
                  {current.run?.httpStatus ? <a href={`/api/ledger/sources/${current.id}/raw`} target="_blank" rel="noreferrer">看原始响应</a> : null}
                  {current.run?.status === "ok" ? <Link to={`/columns/${current.column}`}>看入库的行</Link> : null}
                </div>
                {running ? <p className="ledger-detail-feedback" role="status">正在采集 {run.done}/{run.total}{run.current ? ` · ${run.current}` : ""}</p> : null}
                {error || run.error ? <p className="ledger-detail-error" role="alert">{error || run.error}</p> : null}
              </>
            ) : <p>没有来源。</p>}
        </LedgerDetail>
      </div>
    </div>
  );
}
