import { useEffect, useState } from "react";
import type { CostPrice } from "@followup/core/cost";
import { request } from "../api";
import type { PriceView, SourceView } from "../types";
import { fullTime } from "./InsightLayout";

/** 列表中的来源信息只传输一次。需要原文时按报价编号读取，以免整表反复传送相同网页段落。 */
export function hydratePriceList<T extends PriceView | CostPrice>(rows: T[], sources: SourceView[]): T[] {
  const byId = new Map(sources.map((source) => [source.id, source]));
  return rows.map((row) => {
    const source = byId.get(row.sourceId);
    return { ...row, vendor: source?.vendor ?? "", page: source?.page ?? "", excerpt: "", brief: "" };
  });
}

export function usePriceDetail(id?: number): { row?: PriceView; error?: string; pending: boolean } {
  const [data, setData] = useState<{ id: number; row?: PriceView; error?: string }>();
  useEffect(() => {
    if (!id) return;
    const controller = new AbortController();
    request<PriceView>(`/api/ledger/prices/${id}`, { signal: controller.signal }).then((row) => {
      if (!controller.signal.aborted) setData({ id, row });
    }).catch((reason: Error) => {
      if (!controller.signal.aborted) setData({ id, error: reason.message });
    });
    return () => controller.abort();
  }, [id]);
  return data && data.id === id ? { ...data, pending: false } : { pending: Boolean(id) };
}

export function CostEvidence({ row, stale }: { row: CostPrice; stale: boolean }) {
  const [open, setOpen] = useState(false);
  const detail = usePriceDetail(open ? row.id : undefined);
  return <details className="insight-evidence" onToggle={(event) => setOpen(event.currentTarget.open)}>
    <summary>{row.metric} · {row.price} · 查看条件与原文</summary>
    <p>{row.condition || "官网报价未记录适用条件，请核对原页面。"}</p>
    <p>{fullTime(row.fetchedAt)}{stale ? "；最近采集未成功，当前为保留的旧报价。" : ""} · <a href={row.page} target="_blank" rel="noreferrer">官网原文</a></p>
    {detail.pending ? <p role="status">正在读取报价原文…</p> : detail.error ? <p role="alert">{detail.error}</p> : <pre>{detail.row?.excerpt}</pre>}
  </details>;
}
