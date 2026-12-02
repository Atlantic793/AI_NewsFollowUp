import { useEffect, useState } from "react";
import { request } from "../api";
import { fullTime } from "./InsightLayout";
import type { ChangeDetail, ChangeReviewStatus, ReviewedDiff } from "../insight-types";
import { COLUMN_TITLES, diffText } from "../types";
import { evidenceFields } from "./evidence-fields";

interface ChangesBody { items: ReviewedDiff[]; total: number; limit: number; offset: number }
const STATUS_LABELS: Record<ChangeReviewStatus, string> = { unreviewed: "待核对", confirmed: "已核实", ignored: "已忽略" };

export function ChangesInbox() {
  const [items, setItems] = useState<ReviewedDiff[]>([]);
  const [total, setTotal] = useState(0);
  const [offset, setOffset] = useState(0);
  const [selectedId, setSelectedId] = useState<number | null>(null);
  const [detail, setDetail] = useState<ChangeDetail | null>(null);
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const [refresh, setRefresh] = useState(0);

  useEffect(() => {
    const controller = new AbortController();
    setLoading(true); setError("");
    const query = new URLSearchParams({ limit: "30", offset: String(offset) });
    request<ChangesBody>(`/api/ledger/changes?${query}`, { signal: controller.signal }).then((body) => {
      setItems(body.items); setTotal(body.total);
      setSelectedId((current) => body.items.some((item) => item.id === current) ? current : body.items[0]?.id ?? null);
    }).catch((reason: Error) => { if (!controller.signal.aborted) setError(reason.message); }).finally(() => { if (!controller.signal.aborted) setLoading(false); });
    return () => controller.abort();
  }, [offset, refresh]);

  useEffect(() => {
    if (selectedId === null) { setDetail(null); return; }
    const controller = new AbortController();
    setDetail(null);
    request<{ change: ReviewedDiff; before: ChangeDetail["before"]; after: ChangeDetail["after"] }>(`/api/ledger/changes/${selectedId}`, { signal: controller.signal })
      .then((body) => setDetail({ change: body.change, before: body.before, after: body.after }))
      .catch((reason: Error) => { if (!controller.signal.aborted) setError(reason.message); });
    return () => controller.abort();
  }, [selectedId, refresh]);

  async function mark(status: ChangeReviewStatus) {
    if (selectedId === null || busy) return;
    setBusy(true); setError(""); setNotice("");
    try {
      await request(`/api/ledger/changes/${selectedId}/review`, { method: "POST", body: JSON.stringify({ status }) });
      setNotice(`已将这条变化标记为“${STATUS_LABELS[status]}”。`); setRefresh((value) => value + 1);
    } catch (reason) { setError(reason instanceof Error ? reason.message : "标记没有保存。"); }
    finally { setBusy(false); }
  }

  return <div className="review-workspace">
    <aside className="insight-panel review-queue"><div className="insight-section-head"><h2>已入库变化</h2><span>{total} 条</span></div>
      {loading && !items.length ? <p className="insight-muted" role="status">正在读取变化…</p> : null}
      {!items.length && !loading && !error ? <p className="insight-empty">当前没有已入库变化。</p> : null}
      <div className="review-queue-list">{items.map((item) => <button type="button" key={item.id} className={`review-queue-item${item.id === selectedId ? " selected" : ""}`} aria-pressed={item.id === selectedId} onClick={() => setSelectedId(item.id)}>
        <span className={`review-status ${item.reviewStatus}`}>{STATUS_LABELS[item.reviewStatus]}</span><strong>{item.vendor} · {item.label}</strong><small>{COLUMN_TITLES[item.column]} · {diffText(item)}</small><time>{fullTime(item.fetchedAt)}</time>
      </button>)}</div>
      <Pagination offset={offset} total={total} onOffset={setOffset} />
    </aside>
    <section className="change-detail-area">
      {error ? <p className="insight-error" role="alert">{error}</p> : null}{notice ? <p className="insight-notice" role="status">{notice}</p> : null}
      {!detail && selectedId !== null ? <p className="insight-empty" role="status">正在读取变化详情…</p> : null}
      {detail ? <article className="insight-panel change-detail"><div className="insight-section-head"><div><span className={`review-status ${detail.change.reviewStatus}`}>{STATUS_LABELS[detail.change.reviewStatus]}</span><h2>{detail.change.label}</h2></div><time>{fullTime(detail.change.fetchedAt)}</time></div>
        <p>{detail.change.vendor} · {COLUMN_TITLES[detail.change.column]} · {detail.change.field}</p><p className="change-main-diff"><del>{detail.change.oldValue || "空"}</del><b aria-hidden="true">→</b><ins>{detail.change.newValue || "空"}</ins></p>
        <div className="change-snapshots"><RowEvidence title="变化前记录" row={detail.before} /><RowEvidence title="变化后记录" row={detail.after} /></div>
        <div className="review-actions"><p>将已入库的变化标记为你的核对结果。</p><div><button type="button" className="insight-primary" disabled={busy || detail.change.reviewStatus === "confirmed"} onClick={() => void mark("confirmed")}>{busy ? "正在保存…" : "标记为已核实"}</button><button type="button" className="secondary-button" disabled={busy || detail.change.reviewStatus === "ignored"} onClick={() => void mark("ignored")}>忽略这条变化</button><button type="button" className="secondary-button" disabled={busy || detail.change.reviewStatus === "unreviewed"} onClick={() => void mark("unreviewed")}>恢复待核对</button></div></div>
      </article> : null}
      {!selectedId && !loading && !error ? <p className="insight-empty">已入库变化会显示在这里，展开前后原文后标记核对结果。</p> : null}
    </section>
  </div>;
}

function RowEvidence({ title, row }: { title: string; row: ChangeDetail["before"] }) {
  if (!row) return <section><h3>{title}</h3><p className="insight-muted">没有对应的前后记录。</p></section>;
  const fields = evidenceFields(row);
  return <section><h3>{title}</h3><dl className="change-row-fields">{fields.map(([key, value]) => <div key={key}><dt>{key}</dt><dd>{typeof value === "object" ? JSON.stringify(value) : String(value)}</dd></div>)}</dl>{typeof row.excerpt === "string" ? <details><summary>查看原文摘录</summary><pre>{row.excerpt}</pre></details> : null}</section>;
}

export function Pagination({ offset, total, onOffset }: { offset: number; total: number; onOffset: (offset: number) => void }) {
  const pages = Math.ceil(total / 30);
  return <div className="review-pagination"><button type="button" className="secondary-button" disabled={offset <= 0} onClick={() => onOffset(Math.max(0, offset - 30))}>较新一页</button><span>{total ? `${Math.floor(offset / 30) + 1} / ${pages}` : "0 / 0"}</span><button type="button" className="secondary-button" disabled={offset + 30 >= total} onClick={() => onOffset(offset + 30)}>更早一页</button></div>;
}
