import { quoteUrl } from "../quote-link";
import { useRef, useState } from "react";
import { Link } from "react-router-dom";
import type { SelectedEvidence, TemporalAnswer, TemporalClaim, TemporalPreview } from "@followup/core";
import { fullTime } from "./InsightLayout";
import { LiteralEvidence, QuoteCell } from "./QuoteEvidence";
import { basisLabels, citeLabel, EvidenceTimeline, observedDay, RetrievalProcess, roles } from "./RetrievalProcess";
import { FavoriteButton } from "./AnswerRecords";

interface Props {
  data: TemporalPreview;
  answer?: TemporalAnswer;
  busy: boolean;
  demo: boolean;
  saved: boolean;
  favorite: boolean;
  onFavorite: (value: boolean) => void;
}

export function TemporalResultView({ data, answer, busy, demo, saved, favorite, onFavorite }: Props) {
  const { plan, evidence, coverage, calculations } = data;
  const dialog = useRef<HTMLDialogElement>(null);
  const aside = useRef<HTMLElement>(null);
  const [selection, setSelection] = useState<{ id: string; claim?: TemporalClaim }>();
  const selected = selection?.id ?? evidence[0]?.id ?? "";
  const item = evidence.find((e) => e.id === selected);
  const quotes = selection?.claim?.quotes.filter((q) => q.evidenceId === selected).map((q) => q.quote) ?? [];
  const indexOf = (id: string) => evidence.findIndex((e) => e.id === id) + 1;
  const open = (id: string, claim?: TemporalClaim) => {
    setSelection({ id, claim });
    if (window.matchMedia("(max-width:1099px)").matches) dialog.current?.showModal();
    else aside.current?.scrollTo(0, 0);
  };
  const cite = (id: string, claim?: TemporalClaim) => {
    const entry = evidence.find((e) => e.id === id);
    return entry ? <button type="button" className="temporal-cite" key={id}
      aria-label={`查看证据 ${indexOf(id)} · ${citeLabel(entry)}`}
      aria-pressed={selected === id && (!claim || claim === selection?.claim)} onClick={() => open(id, claim)}>
      [{indexOf(id)}] {citeLabel(entry)}</button> : null;
  };
  const generated = answer?.generationStatus === "generated";
  const title = busy ? "已取回原文，正在生成回答" : generated ? "基于历史证据的回答" :
    !evidence.length ? "没有足够的历史资料" : "已找到的事实与证据";
  const detail = item ? <EvidenceBody key={selected + (selection?.claim?.text ?? "")} evidence={item} quotes={quotes} demo={demo} /> : null;

  return <>
    <div className="result-summary">
      <strong>{plan.entity.vendor} / {plan.entity.name}</strong><span>{plan.from} 至 {plan.to} · 状态日 {plan.stateAt} · {basisLabels[plan.timeBasis]}</span>
      {answer && !demo ? <FavoriteButton key={answer.answerId} id={answer.answerId} value={favorite} onChange={onFavorite} /> : null}
    </div>
    <RetrievalProcess data={data} answer={answer} open={open} selected={selected} busy={busy} />
    <div className={evidence.length ? "temporal-workbench" : ""}>
      <div className="temporal-analysis">
        <section className="insight-panel temporal-answer">
          <div className="temporal-answer-head"><h2>{title}</h2>
            <span>{busy ? "已可查阅" : generated ? saved ? "存档生成结果" : "模型已生成" : "未生成综合回答"}</span></div>
          <EvidenceTimeline data={data} claims={answer?.claims} open={open} selected={selected} />
          {plan.timeBasis === "valid" && evidence.some((e) => e.validFrom > plan.stateAt) ?
            <p className="evidence-limit">计划生效日晚于所问状态日。公告能说明安排，无法据此确认后来是否执行。</p> : null}
          {coverage.missing.length > 0 ? <div className="temporal-notice"><strong>以下事项仍缺少依据</strong>
            <ul>{coverage.missing.map((label) => <li key={label}>{label}</li>)}</ul>
            {!evidence.length ? <p>这段时间没有可用证据。缺少观测不能推出没有变化。</p> : null}</div> : null}
          {answer?.claims.map((claim, i) => <div className="temporal-topic" key={i}>
            <h3>结论 {i + 1} · {plan.topics.find((t) => t.id === claim.topic)?.label}</h3>
            <p>{claim.text}</p><div className="temporal-citations">{claim.evidenceIds.map((id) => cite(id, claim))}</div>
          </div>)}
          {generated && plan.topics.filter((topic) => !answer?.claims.some((claim) => claim.topic === topic.id)).map((topic) =>
            <p key={topic.id} className="insight-muted">{topic.label}没有形成单独结论，请核对检索事实。</p>)}
          {data.warnings.length ? <details className="temporal-notes" open={!evidence.length || undefined}>
            <summary>资料范围与观测间隔 · {data.warnings.length} 条说明</summary><ul>{data.warnings.map((line) => <li key={line}>{line}</li>)}</ul>
          </details> : null}
          <footer><span>{coverage.documentCount} 份文档 · {coverage.observationDays.length} 个观测日期
            {answer ? ` · ${fullTime(answer.createdAt)} 保存` : ""}</span>
            {answer && !demo && !saved ? <Link to={`/ask?answer=${answer.answerId}`}>打开保存的回答</Link> : null}
          </footer>
        </section>
        {calculations.length ? <section className="insight-panel"><h2>同口径价格对照</h2>
          <div className="insight-table-wrap"><table className="insight-table"><thead><tr><th>项目</th><th>前值</th><th>后值</th><th>变化</th><th>两端依据</th></tr></thead>
            <tbody>{calculations.map((c) => {
              const a = evidence.find((e) => e.id === c.evidenceIds[0]), b = evidence.find((e) => e.id === c.evidenceIds[1]);
              return <tr key={c.id}><td>{c.label}<small className="temporal-unit">{c.currency} / {c.unit}</small></td>
                <td>{c.before}</td><td>{c.after}</td><td>{c.delta > 0 ? "+" : ""}{c.delta}{c.percent !== null ? `（${c.percent > 0 ? "+" : ""}${c.percent}%）` : ""}</td>
                <td>{c.evidenceIds.map((id) => cite(id))}
                  {a?.price && b && !demo && observedDay(a) < observedDay(b) ? <Link to={quoteUrl({ ...a.price, sourceId: a.sourceId, product: a.product }, { left: observedDay(a), right: observedDay(b) })}>核对当日末次报价 →</Link> : null}
                </td></tr>;
            })}</tbody></table></div>
          <p className="insight-muted">按引用的两次观测计算。日期对照取当日最后一次完整报价，同日有多次采集时可能不同。</p>
        </section> : null}
        {evidence.length ? <section className="insight-panel evidence-catalog"><h2>检索证据 · {evidence.length} 条</h2>
          <ol className="temporal-evidence-list">{[...evidence].sort((a, b) => (a.publishedAt || a.observedAt).localeCompare(b.publishedAt || b.observedAt)).map((e) =>
            <li key={e.id}><time>{e.publishedAt ? `${e.publishedAt} 发布` : `${observedDay(e)} 采集`}</time>
              <button type="button" className={selected === e.id ? "selected" : ""} onClick={() => open(e.id)} aria-pressed={selected === e.id}>
                <strong>[{indexOf(e.id)}] {e.title}</strong>
                {e.price ? <b>{[e.price.tier, e.price.metric, e.price.amount ?? "未标价", e.price.currency, e.price.unit, e.price.condition].filter((v) => v !== "").join(" · ")}</b> : null}
                <span>{e.sourceId} · {e.roles.map((r) => roles[r]).join("、")} · {fullTime(e.observedAt)} 观测</span>
                {e.validFrom ? <small>原文明示生效日 {e.validFrom}</small> : null}
              </button>
            </li>)}</ol></section> : null}
      </div>
      {item ? <aside className="temporal-evidence-panel" ref={aside} aria-label="历史原文依据">
        <h2>原文依据 · [{indexOf(item.id)}]</h2>{detail}
      </aside> : null}
    </div>
    <dialog className="temporal-evidence-dialog" ref={dialog} aria-labelledby="temporal-evidence-title">
      <div className="temporal-dialog-head"><h2 id="temporal-evidence-title">原文依据 · [{indexOf(selected)}]</h2>
        <button type="button" className="secondary-button" onClick={() => dialog.current?.close()}>关闭</button></div>{detail}
    </dialog>
  </>;
}

function EvidenceBody({ evidence: e, quotes, demo }: { evidence: SelectedEvidence; quotes: string[]; demo: boolean }) {
  let url = "";
  try { const u = new URL(e.sourceUrl || e.url); if (["https:", "http:"].includes(u.protocol)) url = u.href; }
  catch { /* 旧档案没有链接时仍然展示原文。 */ }
  return <><h3>{e.title}</h3>
    <dl><div><dt>来源</dt><dd>{e.vendor} · {e.sourceId}</dd></div>
      <div><dt>观测</dt><dd>{fullTime(e.observedAt)} · 北京时间</dd></div>
      <div><dt>发布</dt><dd>{e.publishedAt || "原文未注明"}</dd></div>
      <div><dt>生效</dt><dd>{e.validFrom || "未见明示的生效日期"}{e.validUntil ? ` · 截止 ${e.validUntil}` : ""}</dd></div>
      <div><dt>版本</dt><dd><code>{e.versionId.slice(0, 12)}</code> · {e.origin === "backfill" ? "旧库回补" : "采集记录"}</dd></div>
    </dl>
    {e.price ? <><p>{e.price.tier} · {e.price.metric} · {e.price.amount ?? "未标价"} {e.price.currency} / {e.price.unit}<br />{e.price.condition}</p>
      <QuoteCell product={e.product} price={e.price} excerpt={e.excerpt} quotes={quotes} />
      {!demo ? <p><Link to={`/history?${new URLSearchParams({ sourceId: e.sourceId, name: e.product, compare: "1", right: observedDay(e) })}`}>打开双日期报价对照</Link></p> : null}</> :
      <><p>{quotes.length ? "当前结论引用的原句" : "保存的原文片段"}</p><LiteralEvidence text={e.excerpt} quotes={quotes} /></>}
    {url ? <a href={url} target="_blank" rel="noreferrer">打开来源网页（当前版本）↗</a> : null}
    <p className="insight-muted">原文取自所选历史版本，官网现有内容可能已更新。</p>
  </>;
}
