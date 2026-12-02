import { useEffect, useState } from "react";
import { ApiError, request } from "../api";
import { Pagination } from "./ChangesInbox";
import { ReviewCase, ReviewQueueItem } from "./ReviewCase";
import type { ReviewDetail, ReviewSummary } from "../insight-types";

interface ReviewListBody { items: ReviewSummary[]; total: number; limit: number; offset: number }
type ReviewFilter = "pending" | "accepted" | "ignored" | "all";
const FILTERS: Array<{ value: ReviewFilter; label: string }> = [
  { value: "pending", label: "待核验" }, { value: "accepted", label: "已接受" }, { value: "ignored", label: "已忽略" }, { value: "all", label: "全部" },
];

export function ReviewQueue() {
  const [filter, setFilter] = useState<ReviewFilter>("pending");
  const [items, setItems] = useState<ReviewSummary[]>([]);
  const [total, setTotal] = useState(0);
  const [offset, setOffset] = useState(0);
  const [selectedId, setSelectedId] = useState<number | null>(null);
  const [detail, setDetail] = useState<ReviewDetail | null>(null);
  const [loadingList, setLoadingList] = useState(true);
  const [loadingDetail, setLoadingDetail] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const [refresh, setRefresh] = useState(0);

  useEffect(() => {
    const controller = new AbortController();
    setLoadingList(true); setError("");
    const query = new URLSearchParams({ status: filter, limit: "30", offset: String(offset) });
    request<ReviewListBody>(`/api/ledger/reviews?${query}`, { signal: controller.signal }).then((body) => {
      setItems(body.items); setTotal(body.total);
      setSelectedId((current) => body.items.some((item) => item.id === current) ? current : body.items[0]?.id ?? null);
    }).catch((reason: Error) => { if (!controller.signal.aborted) setError(reason.message); }).finally(() => { if (!controller.signal.aborted) setLoadingList(false); });
    return () => controller.abort();
  }, [filter, offset, refresh]);

  useEffect(() => {
    if (selectedId === null) { setDetail(null); return; }
    const controller = new AbortController();
    setLoadingDetail(true); setDetail(null);
    request<ReviewDetail>(`/api/ledger/reviews/${selectedId}`, { signal: controller.signal }).then(setDetail)
      .catch((reason: Error) => { if (!controller.signal.aborted) setError(reason.message); }).finally(() => { if (!controller.signal.aborted) setLoadingDetail(false); });
    return () => controller.abort();
  }, [selectedId, refresh]);

  async function resolve(action: "accept" | "ignore") {
    if (selectedId === null || busy || detail?.review.status !== "pending") return;
    setBusy(true); setError(""); setNotice("");
    try {
      await request(`/api/ledger/reviews/${selectedId}/resolve`, { method: "POST", body: JSON.stringify({ action }) });
      setNotice(action === "accept" ? "已接受这次变化，比较基线已更新。" : "已忽略这次变化，原基线保持不变。");
      setRefresh((value) => value + 1);
    } catch (reason) {
      if (reason instanceof ApiError && reason.status === 409) {
        setError(reason.message);
        setRefresh((value) => value + 1);
      } else setError(reason instanceof Error ? reason.message : "核验操作没有保存。");
    } finally { setBusy(false); }
  }

  function changeFilter(value: ReviewFilter) { setFilter(value); setOffset(0); setSelectedId(null); setNotice(""); }
  const selected = items.find((item) => item.id === selectedId);
  return <div className="review-workspace">
    <aside className="insight-panel review-queue">
      <div className="insight-section-head"><h2>核验队列</h2><span>{total} 条</span></div>
      <label>记录状态<select value={filter} onChange={(event) => changeFilter(event.target.value as ReviewFilter)}>{FILTERS.map((item) => <option key={item.value} value={item.value}>{item.label}</option>)}</select></label>
      {loadingList && !items.length ? <p className="insight-muted" role="status">正在读取核验记录…</p> : null}
      {!items.length && !loadingList && !error ? <p className="insight-empty">{filter === "pending" ? "没有待核验的变化。" : "这个筛选条件下没有记录。"}</p> : null}
      <div className="review-queue-list">{items.map((item) => <ReviewQueueItem key={item.id} item={item} selected={item.id === selectedId} onSelect={() => setSelectedId(item.id)} />)}</div>
      <Pagination offset={offset} total={total} onOffset={setOffset} />
    </aside>
    <section className="review-detail-area">
      {error ? <p className="insight-error" role="alert">{error}</p> : null}{notice ? <p className="insight-notice" role="status">{notice}</p> : null}
      {loadingDetail ? <p className="insight-empty" role="status">正在读取两份快照和字段差分…</p> : null}
      {!detail && !loadingDetail && !selected ? <p className="insight-empty">选择一条记录即可并排核对字段差分与原文摘录。</p> : null}
      {detail ? <ReviewCase detail={detail} busy={busy} onResolve={(action) => void resolve(action)} /> : null}
    </section>
  </div>;
}
