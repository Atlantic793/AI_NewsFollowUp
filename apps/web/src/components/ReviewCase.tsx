import type { CleanedSet, FieldDiff } from "@followup/core";
import { Link } from "react-router-dom";
import { fullTime } from "./InsightLayout";
import type { ReviewDetail, ReviewSummary } from "../insight-types";
import { evidenceFields } from "./evidence-fields";

const STATUS_NAMES = { pending: "待核验", accepted: "已接受", ignored: "已忽略", superseded: "已被新基线取代" } as const;

export function ReviewCase({ detail, busy, onResolve }: { detail: ReviewDetail; busy: boolean; onResolve: (action: "accept" | "ignore") => void }) {
  const { review } = detail;
  return <div className="review-case">
    <section className="insight-panel review-summary">
      <div className="review-summary-heading"><div><span className={`review-status ${review.status}`}>{STATUS_NAMES[review.status]}</span><h2>{review.vendor} · {review.sourceLabel}</h2></div><time>{fullTime(review.createdAt)}</time></div>
      <p>{review.reason}</p>
      <p className="insight-muted">{review.beforeCount} 行基线 → {review.afterCount} 行隔离快照 · {review.changeCount} 处差分</p>
      <p className="review-source-link"><Link to={`/columns/${review.column}?source=${encodeURIComponent(review.sourceId)}&changes=1`}>查看当前栏目</Link>{detail.rawAvailable ? <a href={`/api/ledger/reviews/${review.id}/raw`} target="_blank" rel="noreferrer">查看本轮原始响应</a> : null}</p>
      {review.status === "pending" ? <div className="review-actions"><p>确认操作会用右侧隔离快照更新当前比较基线。</p><div><button type="button" className="insight-primary" disabled={busy} onClick={() => onResolve("accept")}>{busy ? "正在处理…" : "接受变化并更新基线"}</button><button type="button" className="secondary-button" disabled={busy} onClick={() => onResolve("ignore")}>忽略这次变化</button></div></div> : null}
    </section>
    <section className="insight-panel diff-panel">
      <div className="insight-section-head"><h2>字段差分 <span className="section-count">{detail.changes.length}</span></h2><span>左侧为原基线，右侧为待核验快照</span></div>
      {detail.changes.length ? <div className="field-diff-list">{detail.changes.map((diff, index) => <FieldDiffRow key={`${diff.key}-${diff.field}-${index}`} diff={diff} />)}</div> : <p className="insight-muted">没有字段差分。</p>}
    </section>
    <div className="review-snapshots"><Snapshot title="原基线" set={detail.before} /><Snapshot title="隔离快照" set={detail.after} /></div>
  </div>;
}

export function ReviewQueueItem({ item, selected, onSelect }: { item: ReviewSummary; selected: boolean; onSelect: () => void }) {
  return <button type="button" className={`review-queue-item${selected ? " selected" : ""}`} aria-pressed={selected} onClick={onSelect}>
    <span className={`review-status ${item.status}`}>{STATUS_NAMES[item.status]}</span><strong>{item.vendor}</strong><span>{item.sourceLabel}</span><small>{item.reason}</small><time>{fullTime(item.createdAt)}</time><em>{item.changeCount} 处差分</em>
  </button>;
}

function FieldDiffRow({ diff }: { diff: FieldDiff }) {
  return <article className="field-diff-row"><div><strong>{diff.label}</strong><span>{diff.field === "row" ? "条目" : diff.field}</span></div><p><del>{diff.oldValue || "空"}</del><b aria-hidden="true">→</b><ins>{diff.newValue || "空"}</ins></p></article>;
}

function Snapshot({ title, set }: { title: string; set: CleanedSet }) {
  return <section className="insight-panel snapshot-panel"><div className="insight-section-head"><h2>{title}</h2><span>{set.rows.length} 行</span></div>
    {set.rows.length ? <ol className="review-row-list">{set.rows.map((row, index) => {
      const record = row as unknown as Record<string, unknown>;
      const heading = String(record.product ?? record.model ?? record.title ?? `第 ${index + 1} 行`);
      const fields = evidenceFields(record);
      return <li key={`${heading}-${index}`}><h3>{heading}</h3><dl>{fields.map(([key, value]) => <div key={key}><dt>{key}</dt><dd>{typeof value === "object" ? JSON.stringify(value) : String(value)}</dd></div>)}</dl>{"excerpt" in record && typeof record.excerpt === "string" ? <pre>{record.excerpt}</pre> : null}</li>;
    })}</ol> : <p className="insight-muted">此基线没有可展示的清洗后行。</p>}
    {set.rejected.length ? <details className="rejected-snapshot"><summary>{set.rejected.length} 条清洗时丢弃记录</summary>{set.rejected.map((row, index) => <article key={`${row.reason}-${index}`}><strong>{row.reason}</strong><pre>{row.excerpt}</pre></article>)}</details> : null}
  </section>;
}
