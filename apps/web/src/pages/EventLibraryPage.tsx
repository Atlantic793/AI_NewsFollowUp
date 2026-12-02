import { useEffect, useState } from "react";
import { Link, useSearchParams } from "react-router-dom";
import { request } from "../api";
import { ArchiveEventEvidence } from "../components/ModelEvidence";
import { InsightLayout } from "../components/InsightLayout";
import type { ArchiveEvent } from "../insight-types";
import { eventTypeName, type EventType } from "../types";

interface LibraryBody { items: ArchiveEvent[]; total: number; limit: number; offset: number; vendors: string[] }
const EVENT_TYPES: EventType[] = ["release", "news", "status", "incident", "cn_access"];

export function EventLibraryPage() {
  const [searchParams] = useSearchParams();
  const [query, setQuery] = useState("");
  const [vendor, setVendor] = useState(searchParams.get("vendor") ?? "");
  const [type, setType] = useState("");
  const [from, setFrom] = useState("");
  const [to, setTo] = useState("");
  const [offset, setOffset] = useState(0);
  const [body, setBody] = useState<LibraryBody | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");

  useEffect(() => {
    const controller = new AbortController();
    const timer = window.setTimeout(() => {
      setLoading(true); setError("");
      const queryParams = new URLSearchParams({ limit: "30", offset: String(offset) });
      if (query.trim()) queryParams.set("q", query.trim());
      if (vendor) queryParams.set("vendor", vendor);
      if (type) queryParams.set("type", type);
      if (from) queryParams.set("from", from);
      if (to) queryParams.set("to", to);
      request<LibraryBody>(`/api/ledger/event-library?${queryParams}`, { signal: controller.signal })
        .then(setBody)
        .catch((reason: Error) => { if (!controller.signal.aborted) setError(reason.message); })
        .finally(() => { if (!controller.signal.aborted) setLoading(false); });
    }, 160);
    return () => { window.clearTimeout(timer); controller.abort(); };
  }, [query, vendor, type, from, to, offset]);

  function setFilter(setter: (value: string) => void, value: string) { setter(value); setOffset(0); }
  function exportHref(format: "csv" | "json" | "md") {
    const params = new URLSearchParams();
    if (query.trim()) params.set("q", query.trim());
    if (vendor) params.set("vendor", vendor);
    if (type) params.set("type", type);
    if (from) params.set("from", from);
    if (to) params.set("to", to);
    params.set("format", format);
    return `/api/ledger/event-library/export?${params}`;
  }
  const pageCount = body ? Math.max(1, Math.ceil(body.total / 30)) : 0;

  return <InsightLayout title="历史事件库" intro="按厂商、动态类型与发布日期搜索所有归档记录。保留原文与收录时间，支持完整导出当前筛选结果。">
    <div className="library-toolbar"><p><Link to="/events">返回事件卡片</Link> · <Link to="/columns/event">打开原始动态表</Link></p><div className="library-exports"><a className="download-button" href={exportHref("csv")} download>导出 CSV</a><a className="secondary-button" href={exportHref("json")} download>导出 JSON</a><a className="secondary-button" href={exportHref("md")} download>导出 Markdown</a></div></div>
    <section className="insight-panel library-filters">
      <label className="library-search">搜索标题与正文<input type="search" value={query} onChange={(event) => setFilter(setQuery, event.target.value)} placeholder="模型名、版本或关键词" /></label>
      <label>厂商<select value={vendor} onChange={(event) => setFilter(setVendor, event.target.value)}><option value="">全部厂商</option>{(body?.vendors ?? []).map((name) => <option key={name} value={name}>{name}</option>)}</select></label>
      <label>动态类型<select value={type} onChange={(event) => setFilter(setType, event.target.value)}><option value="">全部类型</option>{EVENT_TYPES.map((value) => <option key={value} value={value}>{eventTypeName(value)}</option>)}</select></label>
      <label>开始日期<input type="date" value={from} onChange={(event) => setFilter(setFrom, event.target.value)} /></label>
      <label>结束日期<input type="date" value={to} onChange={(event) => setFilter(setTo, event.target.value)} /></label>
    </section>
    <p className="library-count">{body ? `${body.total} 条匹配记录 · 第 ${body.total ? Math.floor(offset / 30) + 1 : 0} / ${pageCount} 页` : "正在检索归档…"}{loading && body ? " · 正在更新" : ""}</p>
    {error ? <p className="insight-error" role="alert">{error}</p> : null}
    {!body && loading ? <p className="insight-empty" role="status">正在读取事件档案…</p> : null}
    {body && body.items.length === 0 ? <p className="insight-empty">没有符合条件的归档事件。可更换关键词或清除日期筛选。</p> : null}
    <div className="evidence-list event-library-list">{(body?.items ?? []).map((row) => <ArchiveEventEvidence key={row.archiveId} row={row} />)}</div>
    {body && body.total > 30 ? <div className="library-pagination"><button type="button" className="secondary-button" disabled={offset === 0} onClick={() => setOffset(Math.max(0, offset - 30))}>较新记录</button><span>显示第 {offset + 1}–{Math.min(offset + body.items.length, body.total)} 条</span><button type="button" className="secondary-button" disabled={offset + 30 >= body.total} onClick={() => setOffset(offset + 30)}>更早记录</button></div> : null}
  </InsightLayout>;
}
