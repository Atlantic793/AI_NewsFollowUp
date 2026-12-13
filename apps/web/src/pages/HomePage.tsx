import { quoteUrl } from "../quote-link";
import { useEffect, useRef, useState } from "react";
import { Link, useNavigate } from "react-router-dom";
import { request } from "../api";
import { COLUMN_TITLES, clock, diffText, type DiffView, type EventView, type HotView, type Kind, type PriceView, type RankView, type RunStatus } from "../types";

interface HomeBody {
  day: string;
  days: number;
  start: string;
  covered: number;
  sourceCoverage: Array<{ id: string; column: Kind; vendor: string; label: string; lastDay: string; inRange: boolean; status: RunStatus | null }>;
  outsideValidity: number;
  latestChange: DiffView | null;
  hotEnabled: { github: boolean; huggingface: boolean; kaggle: boolean };
  hot: HotView[];
  prices: PriceView[];
  priceRows: number;
  usdToCny: number;
  ranks: RankView[];
  events: EventView[];
  outages: number;
  changes: Record<Kind, number>;
  baselines: Record<Kind, boolean>;
  freshness: { latestSuccessAt: string; oldestSuccessAt: string; failed: number; issues: number; neverSucceeded: number; enabled: number };
  highlights: DiffView[];
}

const HOT_IDS = { github: "H01", huggingface: "H02", kaggle: "H03" } as const;
const statusLabels: Record<RunStatus, string> = { ok: "成功", "没抽出": "无有效条目", failed: "失败", skipped: "已跳过" };
const HOME_COLUMNS: Kind[] = ["price", "rank", "hot", "event"];
const BOARDS = [
  { id: "R01", label: "LMArena 文本榜" },
  { id: "R02", label: "SWE-bench Verified" },
  { id: "R03", label: "AA 智能指数" },
];

export function HomePage() {
  const navigate = useNavigate();
  const [days, setDays] = useState(7);
  const [query, setQuery] = useState("");
  const loadId = useRef(0);
  const [data, setData] = useState<HomeBody | null>(null);
  const [error, setError] = useState("");
  const [loading, setLoading] = useState(true);
  const [pendingHot, setPendingHot] = useState<keyof typeof HOT_IDS | null>(null);

  async function load(signal?: AbortSignal) {
    const id = ++loadId.current;
    setLoading(true);
    setError("");
    try {
      const body = await request<HomeBody>(`/api/ledger/home?days=${days}`, { signal });
      if (!signal?.aborted && id === loadId.current) setData(body);
    } catch (reason) {
      if (!signal?.aborted && id === loadId.current) setError(reason instanceof Error ? reason.message : "读取快照失败。");
    } finally {
      if (!signal?.aborted && id === loadId.current) setLoading(false);
    }
  }

  useEffect(() => {
    const controller = new AbortController();
    void load(controller.signal);
    return () => controller.abort();
  }, [days]);

  async function toggleHot(key: keyof typeof HOT_IDS) {
    if (!data || pendingHot) return;
    setPendingHot(key);
    setError("");
    try {
      await request(`/api/ledger/sources/${HOT_IDS[key]}`, { method: "POST", body: JSON.stringify({ enabled: !data.hotEnabled[key] }) });
      await load();
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : "来源开关没有更新。");
    } finally {
      setPendingHot(null);
    }
  }

  return (
    <main id="main-content" tabIndex={-1} className="shot">
      <header className="home-masthead">
        <h1>今日快照</h1>
        {data ? <time dateTime={data.day}>{data.day.replaceAll("-", ".")}</time> : null}
      </header>
      <section className="home-question" aria-labelledby="home-ask">
        <div className="question-label"><h2 id="home-ask">查一段模型历史</h2><Link to="/ask?view=records">我的问答 →</Link></div>
        <form onSubmit={(event) => { event.preventDefault(); navigate(query.trim() ? `/ask?${new URLSearchParams({ query: query.trim() })}` : "/ask"); }}>
          <input aria-label="历史问题" maxLength={500} value={query} onChange={(event) => setQuery(event.target.value)} placeholder="输入模型名称，询问价格、限额或发布变化" />
          <button type="submit" className="insight-primary">时序问答 →</button>
        </form>
        <div className="home-examples"><span>演示回放</span><Link to="/ask?demo=Q01">多项变化</Link><Link to="/ask?demo=Q29">计划生效</Link><Link to="/ask?demo=Q30">缺少采样</Link><Link to="/history?compare=1">双日期报价对照 →</Link></div>
      </section>
      <nav className="home-columns" aria-label="监测栏目">
        {HOME_COLUMNS.map((kind) => <Link key={kind} to={`/columns/${kind}`}>{COLUMN_TITLES[kind]}</Link>)}
      </nav>
      {error ? <div className="home-error"><p role="alert">{error}</p><button type="button" className="secondary-button" onClick={() => void load()}>重新读取快照</button></div> : null}
      {!data && loading ? <p className="home-state" role="status">正在读取今日快照…</p> : null}
      {data ? <>
        <ul className="home-freshness" aria-label="采集状态">
          <li>{data.freshness.latestSuccessAt ? <>最近成功 <strong>{clock(data.freshness.latestSuccessAt)}</strong></> : data.freshness.enabled ? `${data.freshness.enabled} 个启用来源尚未成功` : "当前没有启用的来源"}</li>
          {data.freshness.oldestSuccessAt && data.freshness.oldestSuccessAt !== data.freshness.latestSuccessAt ? <li>最早数据 <strong>{clock(data.freshness.oldestSuccessAt)}</strong></li> : null}
          <li><Link to="/collect">{data.freshness.failed} 个失败 · {data.freshness.issues} 个异常来源</Link></li>
          {data.freshness.latestSuccessAt && data.freshness.neverSucceeded > 0 ? <li>{data.freshness.neverSucceeded}/{data.freshness.enabled} 个启用来源尚未成功</li> : null}
        </ul>
        <section className="home-updates" aria-labelledby="home-updates">
          <div className="home-update-head"><h2 id="home-updates">重点变化</h2>
            <div className="segmented" role="group" aria-label="变化时间范围">{[1, 7, 30].map((n) => <button type="button" key={n} disabled={Boolean(pendingHot)} aria-pressed={days === n} onClick={() => setDays(n)}>{n === 1 ? "今天" : `近 ${n} 天`}</button>)}</div>
            <Link to="/reviews">查看变化核验</Link></div>
          <div className="change-range" aria-live="polite">{loading ? "正在读取变化…" : <>{data.start} 至 {data.day} · {data.covered} / {data.freshness.enabled} 个启用来源采集成功</>}</div>
          {data.sourceCoverage.length ? <details className="home-coverage">
            <summary>按来源查看最近一次采集和成功日期</summary>
            <ul>{data.sourceCoverage.map((source) => <li key={source.id}>
              <Link to={`/columns/${source.column}?source=${source.id}`}>{source.id} · {source.vendor} {source.label}</Link>
              <span>{source.status ? `最近一次${statusLabels[source.status]}` : "无采集记录"}</span>
              <span className={source.inRange ? "covered" : ""}>{source.lastDay ? `${source.lastDay} 成功${source.inRange ? "" : "（区间外）"}` : "尚未成功"}</span>
            </li>)}</ul>
          </details> : null}
          {data.highlights.length ? <ul className="home-update-list">
            {data.highlights.map((diff) => <li key={diff.id}><Link to={`/columns/${diff.column}?changes=1&source=${diff.sourceId}&diff=${diff.id}&day=${diff.fetchedAt.slice(0, 10)}`}><small>{COLUMN_TITLES[diff.column]} · {diff.vendor}</small><strong>{diff.label}</strong><span>{diffText(diff)}</span><time dateTime={diff.fetchedAt}>{clock(diff.fetchedAt)}</time></Link></li>)}
          </ul> : <p className="shot-empty">{data.covered ? "已采集的来源中暂未发现可比变化。首次成功只建立基线。" : <>这段时间没有启用来源成功采集，无法判断是否发生变化。<Link to="/collect">查看采集情况</Link></>}
            {data.latestChange ? <Link className="last-change" to={`/columns/${data.latestChange.column}?changes=1&source=${data.latestChange.sourceId}&day=${data.latestChange.fetchedAt.slice(0, 10)}&diff=${data.latestChange.id}`}>最近一次变化 · {data.latestChange.fetchedAt.slice(0, 10)} · {data.latestChange.label} · {diffText(data.latestChange)} →</Link> : null}</p>}
        </section>
        <div className="home-sheet">
        <section className="home-block" aria-labelledby="home-price">
          <div className="shot-card-head"><h2 id="home-price"><Link to="/columns/price">价目</Link></h2><Changes count={data?.changes.price ?? 0} baseline={data?.baselines.price ?? false} /></div>
          <PriceList rows={data.prices} />
          {data.prices.length === 0 ? <p className="shot-empty">{data.priceRows ? "没有符合当前展示条件的输入价。" : "还没有价目。"}<Link to="/collect">前往采集</Link></p> : null}
          {data.priceRows > 0 ? <p className="shot-foot">全表 {data.priceRows} 行 · 1 美元 = {data.usdToCny} 元{data.outsideValidity ? ` · 已隐藏 ${data.outsideValidity} 条不在明示有效期内的输入价` : ""}</p> : null}
        </section>
        <section className="home-block" aria-labelledby="home-rank">
          <div className="shot-card-head"><h2 id="home-rank"><Link to="/columns/rank">排名</Link></h2><Changes count={data?.changes.rank ?? 0} baseline={data?.baselines.rank ?? false} /></div>
          <div className="shot-boards">
            {BOARDS.map((board) => {
              const top = data.ranks.find((row) => row.sourceId === board.id);
              return (
                <div key={board.id}>
                  <small>{board.label}</small>
                  <strong>{top ? top.model : "暂无数据"}</strong>
                  {top ? <em>{`${top.basis === "sorted" ? "按分数排序" : `第 ${top.rank} 名`} · ${top.score}${top.boardDate ? ` · ${top.boardDate}` : ""}`}</em> : null}
                </div>
              );
            })}
          </div>
        </section>
        <section className="home-block" aria-labelledby="home-hot">
          <div className="shot-card-head"><h2 id="home-hot"><Link to="/columns/hot">热榜</Link></h2><Changes count={data?.changes.hot ?? 0} baseline={data?.baselines.hot ?? false} /></div>
          <div className="shot-pills" role="group" aria-label="热榜采集来源">
            {([["github", "GitHub"], ["huggingface", "Hugging Face"], ["kaggle", "Kaggle"]] as const).map(([key, label]) => <button key={key} type="button" aria-pressed={data.hotEnabled[key]} disabled={pendingHot !== null || loading} onClick={() => void toggleHot(key)}>{label}</button>)}
          </div>
          {pendingHot || loading ? <p className="shot-foot" role="status">正在更新快照…</p> : null}
          <ul className="home-lines">
            {(data?.hot ?? []).map((item) => <li key={item.id}><span className="who">{item.site}</span><span><b>{item.title}</b><small>{item.summary}</small></span></li>)}
            {data && data.hot.length === 0 ? <li className="shot-empty">还没有抓到热榜。</li> : null}
          </ul>
        </section>
        <section className="home-block" aria-labelledby="home-event">
          <div className="shot-card-head">
            <h2 id="home-event"><Link to="/columns/event">厂商动态</Link></h2>
            {data && data.outages > 0 ? <b className="bad">{data.outages} 个组件异常</b> : <Changes count={data?.changes.event ?? 0} baseline={data?.baselines.event ?? false} />}
          </div>
          <ul className="home-lines">
            {(data?.events ?? []).map((item) => (
              <li key={item.id}>
                <span className="who">{item.vendor}</span>
                <span>{item.brief || item.title}</span>
                {item.type === "cn_access" ? <i>中国大陆</i> : <em>{item.date.slice(5)}</em>}
              </li>
            ))}
            {data && data.events.length === 0 ? <li className="shot-empty">还没有官网动态。</li> : null}
          </ul>
        </section>
        </div>
      </> : null}
    </main>
  );
}

function PriceList({ rows }: { rows: PriceView[] }) {
  if (!rows.length) return null;
  return <ul className="home-price-list">{rows.map((row) => <li key={row.id}>
    <div>
      <span>{row.vendor}</span>
      <strong><Link to={quoteUrl(row)}>{row.product}</Link></strong>
      <small>采于 {row.fetchedAt.slice(0, 10)}</small>
      <small>{[row.metric, row.condition].filter(Boolean).join(" · ")}</small>
    </div>
    <div className="home-price-value">
      <strong>{row.price}</strong>
      {row.unit ? <small>{row.unit}</small> : null}
      {row.officialPrice && row.officialPrice !== row.price ? <small>官网 {row.officialPrice}</small> : null}
    </div>
  </li>)}</ul>;
}

function Changes(props: { count: number; baseline: boolean }) {
  if (props.count > 0) return <b>{props.count} 处变化</b>;
  if (props.baseline) return <b>基线</b>;
  return null;
}
