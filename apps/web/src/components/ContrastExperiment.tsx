import { useEffect, useState } from "react";
import type { ContrastDataset, RetrievalMethod } from "@followup/core";
import { request } from "../api";
import { basisLabels } from "./RetrievalProcess";

const methods = [
  ["keyword", "A", "普通关键词", "BM25 文本排序"],
  ["entity", "B", "限定实体", "BM25 + 模型与厂商约束"],
  ["temporal", "C", "时序检索", "按查询计划筛选日期、条件与版本"],
] as const;
const percent = (total: number, n: number) => Math.round(1000 * total / n) / 10;

export function ContrastExperiment() {
  const [data, setData] = useState<ContrastDataset>();
  const [error, setError] = useState("");
  const [id, setId] = useState("T14");
  useEffect(() => {
    const controller = new AbortController();
    request<ContrastDataset>("/api/ledger/temporal/contrast", { signal: controller.signal })
      .then((body) => { if (!controller.signal.aborted) setData(body); })
      .catch((err: Error) => { if (!controller.signal.aborted) setError(err.message); });
    return () => controller.abort();
  }, []);
  if (error) return <p className="insight-error" role="alert">{error}</p>;
  if (!data) return <p role="status">正在读取离线实验结果…</p>;
  const current = data.cases.find((q) => q.id === id) ?? data.cases[0];
  const basis = current.basis as keyof typeof basisLabels;
  const { totals } = data;
  const renderHits = (method: RetrievalMethod) => {
    const result = current.methods[method];
    return <>
      <div className="experiment-case-score"><b>{current.targets.length ? `命中 ${result.covered} / ${current.targets.length} 组` : result.hits.length ? "仍返回候选" : "正确留空"}</b>
        <span>{result.medianMs} ms</span></div>
      {result.hits.length ? <ol>{result.hits.map((hit) => <li key={hit.id}>
        <details>
          <summary><span className={hit.outside ? "hit-outside" : hit.matches.length ? "hit-match" : ""}>
            {hit.outside ? "时间不符" : hit.matches.length ? `命中 ${hit.matches.map((index) => index + 1).join("、")}` : "其他候选"}</span>
            <span>{hit.title}</span></summary>
          <p>{hit.source} · {hit.observed} 采集{hit.published ? ` · ${hit.published} 发布` : ""}
            {hit.validFrom ? ` · ${hit.validFrom} 生效` : ""}{hit.validUntil ? ` · ${hit.validUntil} 截止` : ""}</p>
          <p>版本 <code>{hit.version.slice(0, 12)}</code> · 观测 <code>{hit.id.slice(0, 12)}</code></p><pre>{hit.excerpt}</pre>
        </details>
      </li>)}</ol> : <p className="insight-muted">检索结果为空。</p>}
    </>;
  };
  return <section className="contrast-experiment">
    <div className="experiment-intro"><h2>同一道题，能找齐哪几份证据？</h2>
      <p>离线复测 · 新增 {data.cases.length} 题 · 每组每题最多 {data.budget} 条证据 · 不调用生成模型</p></div>
    <div className="experiment-scores">{methods.map(([key, letter, name, desc]) => {
      const score = totals[key];
      const coverage = percent(score.covered, score.required);
      return <article key={key} data-method={key}>
        <h3><span>{letter}</span>{name}</h3><p>{desc}</p>
        <div className="experiment-total"><strong>{coverage}%</strong><span>覆盖 {score.covered} / {score.required} 组</span></div>
        <div className="measure"><div style={{ width: coverage + "%" }} /></div>
        <dl><div><dt>可答题找齐证据</dt><dd>{score.complete} / {score.answerable} 题</dd></div>
          <div><dt>时间不符的候选</dt><dd>{score.outside} / {score.hits} 条</dd></div>
          <div><dt>无证据题仍返回候选</dt><dd>{score.unsafe} / {score.negative} 题</dd></div>
          <div><dt>检索中位数</dt><dd>{score.medianMs} ms</dd></div>
          <div><dt>检索 P95</dt><dd>{score.p95Ms} ms</dd></div></dl>
      </article>;
    })}</div>
    <p className="evidence-limit">覆盖率按日期、来源及目标条款或价格计分。越界候选代表潜在的错用风险。没有生成回答，本实验无法测量无依据断言率。</p>
    <details className="experiment-spec"><summary>语料、计分与复现方法</summary>
      <p>三组使用相同的冻结归档与 12 月 3 日 P01 标准短上下文节选，共 {data.observedRows} 条报价及公告观测。节选仅加入隔离实验库。题目与原 40 题分开，本组属于专项小样本。</p>
      <p>普通检索对正文和元数据做 BM25 排序，同版同日去重。B 组按厂商和模型筛选。C 组执行系统时序检索。日期、厂商及候选条数上限固定，目标标签不参与排序。</p>
      <p>时间不符包括观测晚于截止日、按发布日期查询时没有处于区间内的发布日期，以及明示有效期与所问时点不符。目标组须同时命中指定日期和事实，空答案题单列。</p>
      <p>每组先预热，再交替计时 {data.repeats} 次。统计检索得到首批结果的本机耗时，排除建库、解析、网络和模型生成。A、B 使用内存索引，C 包含数据库查询与覆盖计算。</p>
      <p>在项目根目录运行 <code>npm run eval:contrast</code>。附加 <code>-- --out 文件名.json</code> 可保存到新文件。</p>
      <p className="quote-hash">语料 SHA-256 <code>{data.corpusSha256}</code><br />节选原文件 SHA-256 <code>{data.supplementSha256}</code><br />题集 SHA-256 <code>{data.questionsSha256}</code></p>
    </details>
    <section className="case-inspector" aria-label="逐题检索对照">
      <label>逐题对照<select value={current.id} onChange={(event) => setId(event.target.value)}>{data.cases.map((q) =>
        <option value={q.id} key={q.id}>{q.id} · {q.query}</option>)}</select></label>
      <div className="case-options">{data.cases.map((q) => <button type="button" key={q.id} aria-pressed={q.id === current.id} onClick={() => setId(q.id)}>{q.id}</button>)}</div>
      <h3>{current.query}</h3><p>{current.vendor} · {current.from} 至 {current.to} · {basisLabels[basis]}</p>
      {current.targets.length ? <ol className="target-list">{current.targets.map((t) => <li key={t}>{t}</li>)}</ol> : <p>预期无符合时间要求的证据。</p>}
      <div className="experiment-hits" key={current.id}>{methods.map(([method, letter, name]) => <article key={method}>
        <h3>{letter} · {name}</h3>{renderHits(method)}</article>)}</div>
    </section>
  </section>;
}
