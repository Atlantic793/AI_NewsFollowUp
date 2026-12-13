import { useEffect, useState } from "react";
import { Link, useSearchParams } from "react-router-dom";
import type { AnswerSummary } from "@followup/core";
import { request } from "../api";
import { fullTime } from "./InsightLayout";

export const DEMOS = [
  { id: "Q01", title: "两则公告，一份报价", model: "gpt-6-luna", hint: "区分 9 月发布、修复和 11 月采价，逐项核对引用。" },
  { id: "Q29", title: "计划何时生效？", model: "Gemini Omni", hint: "站在 12 月 2 日回看，如何表述次日的路由安排？" },
  { id: "Q30", title: "未采样的那一天", model: "gpt-6-luna", hint: "11 月 8 日没有可用观测，不能用以后采到的价格补齐。" },
  { id: "Q35", title: "同名模型，先澄清", model: "GLM-5.2", hint: "同名条目存在多个候选，需要先选定来源与版本。" },
];

export function DemoCases() {
  return <section aria-label="演示模式" className="demo-cases">
    <div className="demo-intro"><h2>演示模式</h2><p>回放已保存的评测结果，无需在线生成。选“填入问题”后，可用当前库重新检索。</p></div>
    <ol>{DEMOS.map(({ id, title, model, hint }) => <li key={id}>
      <span className="case-number">{id}</span>
      <div><h3><Link to={`/ask?demo=${id}`}>{title}</Link> <small>{model}</small></h3><p>{hint}</p></div>
      <div className="demo-links"><Link to={`/ask?prefill=${id}`}>填入问题</Link><Link className="demo-play" to={`/ask?demo=${id}`}>回放 {id} →</Link></div>
    </li>)}</ol>
    <Link className="demo-quote-link" to="/history?example=sol">跨日案例 · 对照 gpt-5.6-sol 两次报价并试算费用 →</Link>
  </section>;
}

export function FavoriteButton({ id, value, onChange }: { id: string; value: boolean; onChange: (favorite: boolean) => void }) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  async function toggle() {
    setBusy(true); setError("");
    try {
      const result = await request<{ favorite: boolean }>(`/api/ledger/temporal/answers/${id}/favorite`,
        { method: "POST", body: JSON.stringify({ favorite: !value }) });
      onChange(result.favorite);
    } catch (err) { setError(err instanceof Error ? err.message : "收藏状态未更新。"); }
    finally { setBusy(false); }
  }
  return <div className="favorite-control"><button type="button" disabled={busy} aria-pressed={value} className="secondary-button"
    onClick={() => void toggle()}>{value ? "★ 已收藏" : "☆ 收藏"}</button>{error ? <span role="alert">{error}</span> : null}</div>;
}

const limit = 10;
interface Records { items: AnswerSummary[]; total: number }

export function AnswerRecords() {
  const [params, setParams] = useSearchParams();
  const q = params.get("q") || "";
  const from = params.get("from") || "", to = params.get("to") || "";
  const favorites = params.get("favorite") === "1";
  const offset = Math.max(0, Number(params.get("offset")) || 0);
  const [revision, setRevision] = useState(0);
  const [data, setData] = useState<Records>();
  const [error, setError] = useState("");
  useEffect(() => {
    const controller = new AbortController();
    setData(undefined); setError("");
    const args = new URLSearchParams({ q, from, to, favorite: favorites ? "1" : "0", limit: String(limit), offset: String(offset) });
    request<Records>(`/api/ledger/temporal/answers?${args}`, { signal: controller.signal })
      .then((body) => { if (!controller.signal.aborted) setData(body); })
      .catch((reason: Error) => { if (!controller.signal.aborted) setError(reason.message); });
    return () => controller.abort();
  }, [q, from, to, favorites, offset, revision]);
  function page(index: number) {
    const next = new URLSearchParams(params);
    next.set("offset", String(index));
    setParams(next);
  }
  return <section className="answer-records">
    <form className="insight-controls record-search" key={params.toString()} onSubmit={(event) => {
      event.preventDefault();
      const values = new FormData(event.currentTarget);
      const next = new URLSearchParams({ view: "records" });
      for (const [name, value] of values) if (typeof value === "string" && value) next.set(name, value);
      setParams(next);
    }}>
      <label>搜索问题、厂商或模型<input type="search" name="q" maxLength={200} defaultValue={q} placeholder="输入关键词" /></label>
      <label>保存起日<input type="date" name="from" defaultValue={from} /></label>
      <label>保存止日<input type="date" name="to" defaultValue={to} /></label>
      <label className="favorites-only"><input type="checkbox" name="favorite" value="1" defaultChecked={favorites} /> 只看收藏</label>
      <button className="insight-primary" type="submit">筛选</button><Link to="/ask?view=records">重置</Link>
    </form>
    {error ? <p role="alert" className="insight-error">{error}</p> : !data ? <p role="status">正在读取问答记录…</p> :
      <><div className="records-head"><h2>问答记录 <small>{data.total} 条</small></h2><span>按北京时间保存 · 打开时沿用当时的证据</span></div>
        {data.items.length ? <ol>{data.items.map((record) => <li key={record.id}>
          <div><span>{record.vendor} · {record.entity} · {fullTime(record.createdAt)}</span>
            <h3><Link to={`/ask?answer=${record.id}`} state={{ records: params.toString() }}>{record.query}</Link></h3>
            <span>{record.status === "insufficient" ? "证据不足" : record.generationStatus === "generated" ? "模型已生成" : "仅有检索事实"}
              {record.status === "partial" ? " · 部分结果" : ""}</span></div>
          <FavoriteButton id={record.id} value={record.favorite} onChange={() => {
            if (favorites && offset && data.items.length === 1) page(offset - limit);
            else setRevision((n) => n + 1);
          }} />
        </li>)}</ol> : <p className="insight-empty">{q || favorites || from || to || offset ? "未找到符合条件的记录。" : "本机还没有保存的回答。"} <Link to="/ask">发起查询</Link> · <Link to="/ask?view=demo">查看演示</Link></p>}
        {data.total > limit || offset > 0 ? <div className="record-pages">
          <button type="button" className="secondary-button" disabled={!offset} onClick={() => page(Math.max(0, offset - limit))}>上一页</button>
          <span>第 {Math.floor(offset / limit) + 1} 页</span>
          <button type="button" className="secondary-button" disabled={offset + limit >= data.total} onClick={() => page(offset + limit)}>下一页</button>
        </div> : null}
      </>}
  </section>;
}
