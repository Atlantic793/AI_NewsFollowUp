import { quoteUrl } from "../quote-link";
import { useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { Link, useParams, useSearchParams } from "react-router-dom";
import { request } from "../api";
import { hydratePriceList, usePriceDetail } from "../components/PriceDetail";
import { HighlightedExcerpt, briefLabel, originLabel, type EvidenceField } from "../components/Evidence";
import { QuoteCell } from "../components/QuoteEvidence";
import { LedgerDetail } from "../components/LedgerDetail";
import { EMPTY_PRICE_FILTERS, cacheOf, contextOf, filterPrices, priceGroup, priceIn, regionOf, sortPrices, type PriceFilters } from "../price-tools";
import { startRun, waitRun } from "../run";
import {
  COLUMN_TITLES,
  clock,
  diffText,
  eventTypeName,
  statusName,
  type EventType,
  type DiffView,
  type EventView,
  type HotView,
  type Kind,
  type PriceView,
  type RankView,
  type SourceView,
  type RowBase,
} from "../types";

interface ColumnBody {
  kind: Kind;
  day: string;
  changes: number;
  push: boolean;
  baseline: boolean;
  usdToCny: number;
  blocked: Array<{ label: string; fallbackId: string; note: string }>;
  sources: SourceView[];
  rows: unknown[];
  diffs: DiffView[];
  watches: string[];
}

interface Brief {
  mode: "llm" | "rule";
  note?: string;
  text: string;
  hits: number;
}

interface Shown {
  id: number;
  rowIds: number[];
  sourceId: string;
  facet: string;
  cells: ReactNode[];
  search: string;
  title: string;
  excerpt: string;
  link: string;
  fetchedAt: string;
  brief: string;
  watchName: string;
  evidence: EvidenceRow[];
}

interface EvidenceRow extends RowBase { title: string; fields: EvidenceField[] }

interface Shape {
  heads: string[];
  facets: Array<{ id: string; label: string }>;
  items: Shown[];
}

export function ColumnPage() {
  const { kind = "price" } = useParams();
  const [params] = useSearchParams();
  const column = (kind in COLUMN_TITLES ? kind : "price") as Kind;
  const columnRef = useRef(column);
  columnRef.current = column;
  const dataRequestId = useRef(0);
  const dataController = useRef<AbortController | null>(null);
  const runController = useRef<AbortController | null>(null);
  const detailDialog = useRef<HTMLDialogElement>(null);
  const [data, setData] = useState<ColumnBody | null>(null);
  const [focus, setFocus] = useState("");
  const [facet, setFacet] = useState("all");
  const [query, setQuery] = useState("");
  const [rowId, setRowId] = useState<number | null>(null);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState("");
  const [grouped, setGrouped] = useState(true);
  const [brief, setBrief] = useState<Brief | null>(null);
  const [briefRowId, setBriefRowId] = useState<number | undefined>();
  const [briefBusy, setBriefBusy] = useState(false);
  const [priceFilters, setPriceFilters] = useState<PriceFilters>({ ...EMPTY_PRICE_FILTERS });
  const [currency, setCurrency] = useState<"cny" | "original">("cny");
  const [order, setOrder] = useState("default");
  const [showChanges, setShowChanges] = useState(params.get("changes") === "1");
  const [evidenceIndex, setEvidenceIndex] = useState(0);
  const [fieldKey, setFieldKey] = useState("");
  const [watchBusy, setWatchBusy] = useState("");
  const [notice, setNotice] = useState("");
  const [pageIndex, setPageIndex] = useState(0);
  const day = params.get("day") ?? "";

  function load() {
    const targetColumn = column;
    if (columnRef.current !== targetColumn) return;
    dataController.current?.abort();
    const controller = new AbortController();
    dataController.current = controller;
    const requestId = ++dataRequestId.current;
    const args = new URLSearchParams();
    if (targetColumn === "price") args.set("view", "summary");
    if (day) args.set("day", day);
    request<ColumnBody>(`/api/ledger/column/${targetColumn}?${args}`, { signal: controller.signal }).then((result) => {
      if (targetColumn === "price") result.rows = hydratePriceList(result.rows as PriceView[], result.sources);
      if (!controller.signal.aborted && columnRef.current === targetColumn && dataRequestId.current === requestId) setData(result);
    }).catch((reason: Error) => {
      if (!controller.signal.aborted && columnRef.current === targetColumn && dataRequestId.current === requestId) setError(reason.message);
    });
  }

  useEffect(() => {
    setData(null);
    setFocus(params.get("source") ?? "");
    setFacet("all");
    setQuery("");
    setRowId(null);
    setBrief(null);
    setBusy("");
    setPriceFilters({ ...EMPTY_PRICE_FILTERS });
    setOrder("default");
    setShowChanges(params.get("changes") === "1");
    load();
    return () => {
      dataRequestId.current += 1;
      dataController.current?.abort();
      runController.current?.abort();
    };
  }, [column, params]);

  async function run() {
    if (!data) return;
    setError("");
    setBusy("正在开始采集");
    const controller = new AbortController();
    runController.current = controller;
    try {
      const ids = data.sources.filter((source) => source.enabled).map((source) => source.id);
      await startRun(ids);
      await waitRun((state) => { if (!controller.signal.aborted && columnRef.current === column) setBusy(state.state === "running" ? `正在抓取 ${state.done}/${state.total}` : ""); }, controller.signal);
      load();
    } catch (reason) {
      if (!controller.signal.aborted) setError(reason instanceof Error ? reason.message : "没有跑完。");
    } finally {
      if (!controller.signal.aborted && columnRef.current === column) setBusy("");
      if (runController.current === controller) runController.current = null;
    }
  }

  async function togglePush() {
    if (!data) return;
    setError("");
    try {
      await request(`/api/ledger/column/${column}/push`, { method: "POST", body: JSON.stringify({ enabled: !data.push }) });
      load();
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : "推送开关没有更新。");
    }
  }

  const priceRows = useMemo(() => (data?.rows ?? []) as PriceView[], [data]);
  const filteredRows = useMemo(() => column === "price" ? sortPrices(filterPrices(priceRows, priceFilters).map((row) => priceIn(row, currency)), order) : data?.rows ?? [], [column, data, priceRows, priceFilters, currency, order]);
  const shape = useMemo(() => shapeOf(column, filteredRows, data?.sources ?? [], column === "price" && grouped && order === "default"), [column, data, filteredRows, grouped, order]);
  const needle = query.trim().toLocaleLowerCase();
  const items = shape.items.filter((item) =>
    (!focus || item.sourceId === focus) && (facet === "all" || item.facet === facet) && (!needle || item.search.includes(needle)));
  useEffect(() => { setPageIndex(0); }, [filteredRows, grouped, focus, facet, needle]);
  const pageSize = column === "price" ? 50 : Math.max(1, items.length);
  const pages = Math.ceil(items.length / pageSize);
  const page = Math.max(0, Math.min(pageIndex, pages - 1));
  const visible = items.slice(page * pageSize, (page + 1) * pageSize);
  const selected = visible.find((item) => item.id === rowId) ?? null;
  const summary = selected?.evidence[evidenceIndex] ?? selected?.evidence[0];
  const detail = usePriceDetail(column === "price" ? summary?.id : undefined);
  const evidence = detail.row ? evidenceOf(detail.row) : summary;
  const filterValues = useMemo(() => column === "price" ? {
    region: priceRows.map(regionOf), context: priceRows.map(contextOf), cache: priceRows.map(cacheOf),
    tier: priceRows.map((row) => row.tier), metric: priceRows.map((row) => row.metric), unit: priceRows.map((row) => row.unit),
  } : null, [column, priceRows]);
  const field = evidence?.fields.find((item) => item.key === fieldKey) ?? evidence?.fields[0];
  const source = data?.sources.find((item) => item.id === focus) ?? null;
  const sourceOf = (id: string) => data?.sources.find((item) => item.id === id);
  const diffs = (data?.diffs ?? []).filter((diff) => !focus || diff.sourceId === focus);
  const activePriceFilters = Object.values(priceFilters).filter(Boolean).length + Number(order !== "default");

  function selectSource(id: string) {
    setFocus(id);
    setRowId(null);
  }

  async function follow(name: string) {
    setWatchBusy(name);
    setError("");
    try {
      await request("/api/ledger/watch", { method: "POST", body: JSON.stringify({ name }) });
      setData((current) => current ? { ...current, watches: [...new Set([...current.watches, name])] } : current);
      setNotice(`已关注 ${name}，可在定制追踪中查看。`);
    } catch (reason) { setError(reason instanceof Error ? reason.message : "关注没有完成。"); }
    finally { setWatchBusy(""); }
  }

  function selectRow(item: Shown, head: string) {
    setRowId(item.id);
    setEvidenceIndex(head === "其他价格及额度" && item.evidence.length > 1 ? 1 : 0);
    setFieldKey(({ "其他价格及额度": item.evidence.length > 1 ? "price" : "quota", "价格": "price", "日期": "date", "分数": "score", "票数": "votes", "单位": "unit", "条件": "condition", "额度与重置": "quota", "产品": "product", "模型": "model", "名次": "rank", "标题": "title" } as Record<string, string>)[head] ?? "");
    detailDialog.current?.showModal();
  }

  async function summarize(rowId?: number) {
    const item = rowId === undefined ? undefined : shape.items.find((item) => item.id === rowId);
    const text = item?.title ?? query;
    if (!text.trim()) return;
    setBriefBusy(true);
    setBrief(null);
    setBriefRowId(rowId);
    setError("");
    try {
      setBrief(await request<Brief>(`/api/ledger/column/${column}/brief`, {
        method: "POST",
        body: JSON.stringify({ query: text, rowIds: item?.rowIds }),
      }));
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : "概括没有完成。");
    } finally {
      setBriefBusy(false);
    }
  }

  const pager = pages > 1 ? <div className="price-pager" role="group" aria-label="价目分页">
    <button type="button" className="secondary-button" disabled={!page} onClick={() => setPageIndex(page - 1)}>上一页</button>
    <label>第 <select aria-label="跳到页" value={page} onChange={(event) => setPageIndex(Number(event.target.value))}>
      {Array.from({ length: pages }, (_, index) => <option key={index} value={index}>{index + 1}</option>)}
    </select> / {pages} 页</label>
    <button type="button" className="secondary-button" disabled={page + 1 >= pages} onClick={() => setPageIndex(page + 1)}>下一页</button>
  </div> : null;

  return (
    <div className="desk ledger-desk">
      <header className="desk-top">
        <Link className="desk-back" to="/" aria-label="回到首页">←</Link>
        <h1 className="desk-title">{COLUMN_TITLES[column]}</h1>
        <span className="desk-status">{data ? data.baseline && !data.changes ? "基线，还没有上一轮可比" : `${day || "今日"} ${data.changes} 处变化` : error ? "栏目读取失败" : "正在读取栏目…"}</span>
        <div className="desk-top-gap" />
        <Link className="desk-shortcut" to="/watch">定制追踪</Link>
        <Link className="desk-shortcut" to="/digests">查看简报</Link>
        <button className="desk-go" type="button" disabled={Boolean(busy)} onClick={() => void run()}>{busy || "立即抓取"}</button>
        <label className="desk-morning">
          生成本地简报
          <button className={data?.push ? "desk-switch on" : "desk-switch"} type="button" role="switch" aria-label="生成本地简报" aria-checked={Boolean(data?.push)} title="采集后追加当天简报，可查看、复制和下载" onClick={() => void togglePush()}><i /></button>
        </label>
      </header>
      {error ? <p className="ledger-error" role="alert">{error}</p> : null}
      {notice ? <p className="action-notice" role="status">{notice}</p> : null}
      <div className="desk-body">
        <aside className="desk-side" style={{ width: 210 }}>
          <label className="ledger-source-select">来源
            <select value={focus} onChange={(event) => selectSource(event.target.value)}>
              <option value="">全部来源 · {shape.items.length} 行</option>
              {(data?.sources ?? []).map((item) => <option value={item.id} key={item.id}>{item.vendor} · {item.label} · {statusName(item.run, item.enabled)}</option>)}
            </select>
          </label>
          <div className="archive">
            <h2>来源</h2>
            <button className={focus === "" ? "archive-row on" : "archive-row"} type="button" aria-pressed={!focus} onClick={() => selectSource("")}>
              <span>全部来源</span>
              <em>{shape.items.length} 行</em>
            </button>
            {(data?.sources ?? []).map((item) => (
              <button key={item.id} className={item.id === focus ? "archive-row on" : "archive-row"} type="button" aria-pressed={item.id === focus} onClick={() => selectSource(item.id)}>
                <span className="source-name"><b>{item.vendor}</b>{item.label}</span>
                <em className={item.run && item.run.status !== "ok" ? "warn" : ""}>{statusName(item.run, item.enabled)}</em>
              </button>
            ))}
          </div>
        </aside>
        <div className="desk-split" />
        <main id="main-content" tabIndex={-1} className="desk-main ledger-main">
          <div className="ledger-sheet">
            <div className="ledger-tools">
              <input value={query} onChange={(event) => { setQuery(event.target.value); setBrief(null); }} placeholder="搜模型、产品、标题" aria-label="搜索" />
              <button type="button" disabled={briefBusy || !query.trim()} onClick={() => void summarize()}>{briefBusy ? "概括中" : "概括"}</button>
              {column === "price" ? <button type="button" disabled={order !== "default"} className={grouped && order === "default" ? "on" : ""} aria-pressed={grouped && order === "default"} onClick={() => setGrouped((value) => !value)}>按产品合并</button> : null}
              <button type="button" className={showChanges ? "on" : ""} aria-expanded={showChanges} onClick={() => setShowChanges((value) => !value)}>{day || "今日"}变化{data ? `（${data.changes}）` : ""}</button>
              {shape.facets.length > 0 ? (
                <div className="ledger-facets">
                  {[{ id: "all", label: "全部" }, ...shape.facets].map((item) => (
                    <button key={item.id} type="button" className={facet === item.id ? "on" : ""} aria-pressed={facet === item.id} onClick={() => setFacet(item.id)}>{item.label}</button>
                  ))}
                </div>
              ) : null}
              <span className="ledger-count">{items.length} 行</span>
            </div>
            {filterValues ? <details className="price-filter-panel">
              <summary>价格筛选与排序{activePriceFilters ? `（${activePriceFilters} 项已用）` : ""}<span>{currency === "cny" ? "人民币" : "官网原币种"}</span></summary>
              <div className="price-filters">
              <PriceSelect label="地域" value={priceFilters.region} values={filterValues.region} onChange={(region) => setPriceFilters((current) => ({ ...current, region }))} />
              <PriceSelect label="上下文" value={priceFilters.context} values={filterValues.context} onChange={(context) => setPriceFilters((current) => ({ ...current, context }))} />
              <PriceSelect label="缓存" value={priceFilters.cache} values={filterValues.cache} onChange={(cache) => setPriceFilters((current) => ({ ...current, cache }))} />
              <PriceSelect label="档位" value={priceFilters.tier} values={filterValues.tier} onChange={(tier) => setPriceFilters((current) => ({ ...current, tier }))} />
              <PriceSelect label="计价项" value={priceFilters.metric} values={filterValues.metric} onChange={(metric) => setPriceFilters((current) => ({ ...current, metric }))} />
              <PriceSelect label="单位" value={priceFilters.unit} values={filterValues.unit} onChange={(unit) => setPriceFilters((current) => ({ ...current, unit }))} />
              <label>币种<select aria-label="币种" value={currency} onChange={(event) => setCurrency(event.target.value as "cny" | "original")}><option value="cny">人民币</option><option value="original">官网原币种</option></select></label>
              <label>价格排序<select aria-label="价格排序" value={order} onChange={(event) => setOrder(event.target.value)}><option value="default">来源顺序</option><option value="asc">价格从低到高</option><option value="desc">价格从高到低</option></select></label>
              <button className="secondary-button" type="button" onClick={() => { setPriceFilters({ ...EMPTY_PRICE_FILTERS }); setOrder("default"); }}>重置筛选</button>
              </div>
              <p className="ledger-note">{currency === "cny" ? `按固定展示汇率 1 美元 = ${data?.usdToCny ?? 7.2} 元换算。` : "当前显示官网原币种。"}地域与上下文按页面已注明的条件筛选；“未注明”表示当前报价行没有记录。{order !== "default" ? `当前按计价项、单位和币种分成 ${new Set((filteredRows as PriceView[]).map(priceGroup)).size} 组，各组内排序；未标价排在末尾。排序时显示每一格。` : "先确认档位、计价项和单位，再比较价格。"}</p>
            </details> : null}
            {showChanges ? <section className="column-changes" aria-label="今日变化">
              <h2>{day || "今日"}变化 · {source ? `${source.vendor} ${source.label}` : "全部来源"}</h2>
              {diffs.length ? <ul>{diffs.map((diff) => <li key={diff.id} id={`diff-${diff.id}`} className={params.get("diff") === String(diff.id) ? "selected-diff" : ""}><small>{diff.vendor} · {clock(diff.fetchedAt)}</small><button type="button" onClick={() => setQuery(diff.label)}>{diff.label}</button><span>{diffText(diff)}</span></li>)}</ul> : <p>所选日期没有记录到变化。首次成功采集只建立基线。</p>}
              {(data?.changes ?? 0) > (data?.diffs.length ?? 0) ? <p>此处显示最近 {data?.diffs.length} 处，更多变化可在当天简报中查看。</p> : null}
            </section> : null}
            {brief && briefRowId === undefined ? <ColumnBrief brief={brief} /> : null}
            {column === "event" && facet === "cn_access" && items.length === 0 ? <p className="ledger-note">这些官网页面没有在同一句里同时写到中国大陆和注册、调用或付款，所以这里是空的。</p> : null}
            {source?.stale ? (
              <p className="ledger-note">本轮没有新的正文：{source.staleReason}。下面是上次成功的内容，抓取于 {clock(source.rowsFetchedAt ?? "")}。</p>
            ) : source && source.run && source.run.status !== "ok" ? (
              <p className="ledger-note">{statusName(source.run, source.enabled)}：{source.run.error}。<Link to="/collect">去采集页看这一页的抓取和清洗记录</Link></p>
            ) : null}
            {items.length === 0 && source?.fallbackId ? (
              <p className="ledger-note">这一页还没有可显示的行。{source.fallbackNote} <button type="button" onClick={() => setFocus(source.fallbackId ?? "")}>改看 {source.fallbackId}</button></p>
            ) : null}
            {items.length > 0 ? (
              <>
              {pager}
              <p className="ledger-caption" id="column-table-hint">选择表格字段核对原文。表格较宽时可横向滚动。</p>
              <div className="ledger-table-scroll" role="region" aria-label={COLUMN_TITLES[column]} aria-describedby="column-table-hint" tabIndex={0}>
              <table className={`${column}-table`}>
                <thead><tr>{shape.heads.map((head) => <th key={head}>{head}</th>)}{column !== "event" ? <th>关注</th> : null}</tr></thead>
                <tbody>
                  {visible.map((item) => (
                    <tr key={item.id} tabIndex={0} className={item.id === selected?.id ? "on" : ""} onKeyDown={(event) => { if (event.target === event.currentTarget && (event.key === "Enter" || event.key === " ")) { event.preventDefault(); selectRow(item, ""); } }}>
                      {item.cells.map((cell, index) => <td key={index} onClick={(event) => { event.currentTarget.parentElement?.focus({ preventScroll: true }); selectRow(item, shape.heads[index] ?? ""); }}>{cell}</td>)}
                      {column !== "event" ? <td><button className="follow-button" type="button" disabled={!item.watchName || Boolean(watchBusy) || data?.watches.includes(item.watchName)} onClick={(event) => { event.stopPropagation(); void follow(item.watchName); }}>{data?.watches.includes(item.watchName) ? "已关注" : watchBusy === item.watchName ? "关注中" : "关注"}</button></td> : null}
                    </tr>
                  ))}
                </tbody>
              </table>
              </div>
              {pager}
              </>
            ) : null}
            {data && items.length === 0 ? <p className="shot-empty ledger-empty">{emptyText(source, shape.items.length > 0)}</p> : null}
            {(data?.blocked ?? []).map((page) => <p key={page.label} className="ledger-note">{page.label}：{page.note}</p>)}
            {column === "price" ? <p className="ledger-caption"><Link to="/costs">订阅体检与费用试算</Link> · <Link to={source ? `/history?sourceId=${encodeURIComponent(source.id)}` : "/history"}>查看价格历史时间线</Link></p> : null}
            {column === "rank" ? <p className="ledger-caption"><Link to={source ? `/history?sourceId=${encodeURIComponent(source.id)}` : "/history"}>查看榜单历史时间线</Link></p> : null}
            {column === "event" ? <p className="ledger-caption"><Link to="/events">按事件卡片查看，展开同一事件的全部来源</Link></p> : null}
          </div>
        </main>
        <div className="desk-split" />
        <LedgerDetail title="原文片段" width={340} dialog={detailDialog}>
            {selected ? (
              <>
                <p className="excerpt-title">{selected.evidence.length > 1 ? `${selected.watchName} · ${evidence?.title ?? ""}` : selected.title}</p>
                {selected.evidence.length > 1 ? <label className="evidence-choice">计价项<select aria-label="核对计价项" value={evidenceIndex} onChange={(event) => { setEvidenceIndex(Number(event.target.value)); setFieldKey(""); }}>{selected.evidence.map((item, index) => <option key={item.id} value={index}>{item.title}</option>)}</select></label> : null}
                {detail.error ? <p role="alert">{detail.error}</p> : detail.pending ? <p role="status">正在读取官网原文…</p> : <>
                <div className="evidence-tags"><span className="tag">{originLabel(evidence?.provenance?.extraction)}</span>{(evidence?.provenance?.modelFields ?? []).map((key) => <span className="tag tag-cn_access" key={key}>模型补充：{({ condition: "条件", quota: "额度", reset: "重置" } as Record<string, string>)[key] ?? key}</span>)}</div>
                {evidence?.brief ? <p><small>{briefLabel(evidence.provenance?.brief)}</small><br />{evidence.brief}</p> : null}
                <div className="evidence-fields">{(evidence?.fields ?? []).map((item) => <button className={field?.key === item.key ? "on" : ""} type="button" key={item.key} onClick={() => setFieldKey(item.key)}>{item.label}：{item.value}</button>)}</div>
                {detail.row && field?.key === "price" ?
                  <QuoteCell product={detail.row.product} price={{ ...detail.row, amount: detail.row.officialAmount ?? detail.row.amount, condition: detail.row.officialCondition ?? detail.row.condition }} excerpt={detail.row.excerpt} />
                  : <><blockquote><HighlightedExcerpt text={evidence?.excerpt || "这一行没有留下原文片段。"} value={field?.value ?? ""} /></blockquote>
                    <p className="evidence-help">黄色标记为在原文中匹配的字段。归一化后的写法可能不同，请结合整段核对。</p></>}
                </>}
                {detail.row ? <p><Link to={quoteUrl(detail.row)}>双日期报价对照</Link></p> : null}
                {selected.link ? <a href={selected.link} target="_blank" rel="noreferrer">打开原页面</a> : null}
                <button type="button" disabled={briefBusy} onClick={() => void summarize(selected.id)}>{briefBusy && briefRowId === selected.id ? "正在概括…" : "概括这一段"}</button>
                {brief && briefRowId === selected.id ? <ColumnBrief brief={brief} /> : null}
                {error && briefRowId === selected.id ? <p className="ledger-detail-error" role="alert">{error}</p> : null}
                <p>来源：{sourceOf(selected.sourceId)?.vendor} · {sourceOf(selected.sourceId)?.label}</p>
                <p>抓取于 {clock(selected.fetchedAt)}</p>
              </>
            ) : <p>点中间的一行，这里显示这一行在原页面里的那一段文字。</p>}
        </LedgerDetail>
      </div>
    </div>
  );
}

function ColumnBrief({ brief }: { brief: Brief }) {
  return <pre className="ledger-brief" role="status">{brief.mode === "llm" ? "模型概括" : "规则概括"} · {brief.hits} 行原文{brief.note ? `\n${brief.note}` : ""}{`\n${brief.text}`}</pre>;
}

function emptyText(source: SourceView | null, hasRows: boolean): string {
  if (source?.fallbackId) return "上面写了可以改看的来源。";
  if (source?.stale) return "上面是上次成功的内容。";
  if (hasRows) return "没有符合筛选条件的行。";
  if (source && !source.enabled) return "这个来源没有启用。";
  if (source?.run?.status === "没抽出") return "没抽出。若上一轮成功过，那些行还留着。";
  return "还没有数据。点「立即抓取」跑一轮。";
}

function PriceSelect({ label, value, values, onChange }: { label: string; value: string; values: string[]; onChange: (value: string) => void }) {
  return <label>{label}<select aria-label={label} value={value} onChange={(event) => onChange(event.target.value)}><option value="">全部</option>{[...new Set(values)].filter(Boolean).sort().map((option) => <option key={option} value={option}>{option}</option>)}</select></label>;
}

function evidenceOf(row: PriceView | RankView | HotView | EventView): EvidenceRow {
  const fields: EvidenceField[] = [];
  const add = (key: string, label: string, value: string) => { if (value) fields.push({ key, label, value }); };
  let title = "";
  if ("product" in row) {
    title = `${row.metric} · ${row.officialPrice ?? row.price}`;
    add("price", "官网价格", row.officialPrice ?? row.price);
    add("unit", "单位", row.unit);
    add("product", "产品", row.product);
    add("condition", "条件", row.officialCondition ?? row.condition);
    add("quota", "额度", row.quota);
    add("reset", "重置", row.reset);
  } else if ("model" in row) {
    title = row.model;
    add("score", "分数", row.score);
    add("model", "模型", row.model);
    if (row.basis === "printed") add("rank", "名次", String(row.rank));
    add("votes", "票数", row.votes);
    add("date", "日期", row.boardDate);
  } else {
    title = row.title;
    if ("date" in row) add("date", "日期", row.date);
    else add("rank", "名次", String(row.rank));
    add("title", "标题", row.title);
  }
  return { ...row, title, fields };
}

function priceItem(row: PriceView, extra = ""): Shown {
  return {
    id: row.id,
    rowIds: [row.id],
    sourceId: row.sourceId,
    facet: row.kind,
    get cells() { return [
      <div key="p"><b>{row.product}</b><small>{row.vendor} · {row.tier}</small></div>,
      <div key="m"><b className="num">{row.price}</b><small>{row.metric} · {row.unit || "单位未注明"}</small></div>,
      row.condition || "—",
      <span key="q" className="clip">{extra || [row.quota, row.reset].filter(Boolean).join("；") || "—"}</span>,
    ]; },
    search: `${row.vendor} ${row.product} ${row.metric} ${row.condition} ${row.tier} ${row.price} ${row.unit} ${row.quota} ${row.reset}`.toLocaleLowerCase(),
    title: `${row.product} · ${row.metric}${row.condition ? ` · ${row.condition}` : ""}`,
    excerpt: row.excerpt,
    link: row.page,
    fetchedAt: row.fetchedAt,
    brief: row.brief,
    watchName: row.watchName ?? row.product,
    evidence: [evidenceOf(row)],
  };
}

function groupPriceItems(rows: readonly PriceView[]): Shown[] {
  const groups = new Map<string, PriceView[]>();
  for (const row of rows) {
    const key = JSON.stringify([row.sourceId, row.kind, row.product, row.tier, row.officialCondition ?? row.condition, row.unit, row.officialCurrency, row.quota, row.reset]);
    const list = groups.get(key) ?? [];
    list.push(row);
    groups.set(key, list);
  }
  return [...groups.values()].map((list) => {
    const head = list.find((row) => row.metric === "输入" || row.metric.startsWith("输入")) ?? list[0];
    if (!head) return priceItem(list[0] as PriceView);
    const rest = list.filter((row) => row !== head).map((row) => `${row.metric} ${row.price}${row.unit ? ` ${row.unit}` : ""}`);
    const item = priceItem(head, [...rest, head.quota, head.reset].filter(Boolean).join("；"));
    item.rowIds = list.map((row) => row.id);
    item.evidence = [head, ...list.filter((row) => row !== head)].map(evidenceOf);
    item.search = list.map((row) => `${row.vendor} ${row.product} ${row.metric} ${row.condition}`).join(" ").toLocaleLowerCase();
    item.search += " " + [head.tier, head.unit, head.price, ...rest].join(" ").toLocaleLowerCase();
    return item;
  });
}

function shapeOf(kind: Kind, rows: unknown[], sources: SourceView[], groupPrices: boolean): Shape {
  const vendorOf = (id: string) => sources.find((source) => source.id === id)?.vendor ?? "";
  switch (kind) {
    case "price":
      return {
        heads: ["产品", "价格", "条件", groupPrices ? "其他价格及额度" : "额度与重置"],
        facets: [{ id: "api", label: "API 按量" }, { id: "plan", label: "套餐" }],
        items: groupPrices ? groupPriceItems(rows as PriceView[]) : (rows as PriceView[]).map((row) => priceItem(row)),
      };
    case "rank":
      return {
        heads: ["模型", "名次", "分数", "榜单", "机构", "票数", "榜单日期"],
        facets: [],
        items: (rows as RankView[]).map((row) => ({
          id: row.id,
          rowIds: [row.id],
          sourceId: row.sourceId,
          facet: "",
          cells: [<b key="m">{row.model}</b>, <span key="r" className="num">{row.basis === "sorted" ? `${row.rank}（按分数）` : row.rank}</span>, <span key="s" className="num">{row.score}</span>, row.board, row.org || "—", row.votes || "—", row.boardDate || "页面未印日期"],
          search: `${row.board} ${row.model} ${row.org}`.toLocaleLowerCase(),
          title: `${row.board} ${row.basis === "sorted" ? "按分数排序" : `第 ${row.rank} 名`} · ${row.model}`,
          excerpt: row.excerpt,
          link: row.page,
          fetchedAt: row.fetchedAt,
          brief: row.brief,
          watchName: row.watchName ?? row.model,
          evidence: [evidenceOf(row)],
        })),
      };
    case "hot":
      return {
        heads: ["条目", "来源", "名次", "热度", "简介"],
        facets: [],
        items: (rows as HotView[]).map((row) => ({
          id: row.id,
          rowIds: [row.id],
          sourceId: row.sourceId,
          facet: "",
          cells: [<a key="t" href={row.url} target="_blank" rel="noreferrer" onClick={(event) => event.stopPropagation()}>{row.title}</a>, row.site, <span key="r" className="num">{row.rank}</span>, row.heat.replace(/(\d[\d,]*)\s+stars today/gi, "$1 个今日星标") || "—", row.summary || "—"],
          search: `${row.site} ${row.title} ${row.summary}`.toLocaleLowerCase(),
          title: row.title,
          excerpt: row.excerpt,
          link: row.url,
          fetchedAt: row.fetchedAt,
          brief: row.brief,
          watchName: row.title,
          evidence: [evidenceOf(row)],
        })),
      };
    case "event": {
      const types: EventType[] = ["release", "news", "status", "incident", "cn_access"];
      return {
        heads: ["标题", "厂商", "日期", "类型", "说明"],
        facets: types.map((type) => ({ id: type, label: eventTypeName(type) })),
        items: (rows as EventView[]).map((row) => {
          const line = row.brief || "说明见右侧原文";
          const headline = row.type === "status" || /\p{Script=Han}/u.test(row.title) ? row.title : line;
          const note = line !== headline ? line : (row.detail || "—");
          return {
          id: row.id,
          rowIds: [row.id],
          sourceId: row.sourceId,
          facet: row.type,
          cells: [<b key="h">{headline}</b>, <span key="v" className="nowrap">{row.vendor || vendorOf(row.sourceId)}</span>, <span key="d" className="num nowrap">{row.date}</span>, <span key="t" className={`tag tag-${row.type}`}>{eventTypeName(row.type)}</span>, <span key="x" className="clip">{note}</span>],
          search: `${row.vendor} ${row.title} ${row.detail} ${row.brief}`.toLocaleLowerCase(),
          title: headline,
          excerpt: row.excerpt,
          link: row.url,
          fetchedAt: row.fetchedAt,
          brief: row.brief,
          watchName: "",
          evidence: [evidenceOf(row)],
          };
        }),
      };
    }
    default: {
      const unreachable: never = kind;
      return unreachable;
    }
  }
}
