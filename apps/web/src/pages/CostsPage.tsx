import { useEffect, useMemo, useRef, useState, type FormEvent } from "react";
import { CostEvidence, hydratePriceList } from "../components/PriceDetail";
import { Link, useSearchParams } from "react-router-dom";
import { apiMetric, auditSubscriptions, planMonthlyCost, type ApiEstimate, type CostPrice, type Subscription } from "@followup/core/cost";
import { request } from "../api";
import { InsightLayout, fullTime, yuan } from "../components/InsightLayout";
import type { CostCatalog } from "../insight-types";

const STORAGE_KEY = "headline-chaser-cost-profile-v1";
function savedProfile(): { subscriptions: Subscription[]; budget: number } {
  try {
    const value = JSON.parse(localStorage.getItem(STORAGE_KEY) ?? "null");
    if (value?.version === 1 && Array.isArray(value.subscriptions) && typeof value.budget === "number") {
      auditSubscriptions(value.subscriptions, value.budget);
      return value;
    }
  } catch { /* 浏览器存储不可用或旧方案损坏时，从空清单开始。 */ }
  return { subscriptions: [], budget: 0 };
}
const numeric = (value: string) => value.trim() === "" ? NaN : Number(value);

const groupKey = (row: CostPrice) => JSON.stringify([row.sourceId, row.product, row.tier]);

export function CostsPage() {
  const [params] = useSearchParams();
  const [catalog, setCatalog] = useState<CostCatalog | null>(null);
  const [tab, setTab] = useState<"plans" | "api">(params.has("name") ? "api" : "plans");
  const [profile] = useState(savedProfile);
  const [subscriptions, setSubscriptions] = useState(profile.subscriptions);
  const [budget, setBudget] = useState(String(profile.budget));
  const [planId, setPlanId] = useState("");
  const [exchangeRate, setExchangeRate] = useState("7.2");
  const [group, setGroup] = useState("");
  const [priceIds, setPriceIds] = useState({ input: "", output: "", cached: "" });
  const [usage, setUsage] = useState({ input: "1000000", output: "200000", cached: "0" });
  const [result, setResult] = useState<ApiEstimate | null>(null);
  const [busy, setBusy] = useState(false);
  const [conditionsConfirmed, setConditionsConfirmed] = useState(false);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const calculationVersion = useRef(0);
  const exchangeEdited = useRef(false);
  function invalidateEstimate() { calculationVersion.current += 1; setResult(null); setConditionsConfirmed(false); }
  useEffect(() => {
    let active = true;
    const controller = new AbortController();
    request<CostCatalog>("/api/ledger/cost/catalog?view=summary", { signal: controller.signal }).then((data) => {
      if (!active) return;
      data.prices = hydratePriceList(data.prices, data.sources);
      setCatalog(data);
      if (!exchangeEdited.current) setExchangeRate(String(data.usdToCny));
      const target = data.prices.find((row) => row.product === params.get("name") && row.sourceId === params.get("sourceId") &&
        (!params.has("tier") || row.tier === params.get("tier")) && apiMetric(row) !== "other");
      if (target) setGroup(groupKey(target));
      else if (params.has("name")) setNotice("当前目录没有该模型可供试算的 token 报价，请手动选择。");
    }).catch((reason: Error) => { if (active) setError(reason.message); });
    return () => { active = false; controller.abort(); };
  }, [params]);
  let audit: ReturnType<typeof auditSubscriptions> | null = null;
  let auditError = "";
  try { audit = auditSubscriptions(subscriptions, numeric(budget)); } catch (reason) { auditError = reason instanceof Error ? reason.message : "请核对订阅清单。"; }
  const { plans, byGroup } = useMemo(() => {
    const plans: CostPrice[] = [];
    const byGroup = new Map<string, { label: string; rows: CostPrice[] }>();
    for (const row of catalog?.prices ?? []) {
      if (row.kind === "plan") plans.push(row);
      if (apiMetric(row) === "other") continue;
      const key = groupKey(row);
      if (!byGroup.has(key)) byGroup.set(key, { label: `${row.vendor} / ${row.product} / ${row.tier}`, rows: [] });
      byGroup.get(key)?.rows.push(row);
    }
    return { plans, byGroup };
  }, [catalog]);
  const selectedRows = byGroup.get(group)?.rows ?? [];
  const rate = numeric(exchangeRate);
  const selectedConditions = [...new Set(Object.values(priceIds).filter(Boolean).map((id) => selectedRows.find((row) => row.id === Number(id))?.condition ?? "条件未注明"))];
  function updateItem(id: string, patch: Partial<Subscription>) { setSubscriptions((items) => items.map((item) => item.id === id ? { ...item, ...patch } : item)); setNotice(""); }
  function addPlan() {
    setError(""); setNotice("");
    const row = plans.find((item) => String(item.id) === planId);
    const quote = row ? planMonthlyCost(row, rate) : null;
    if (row && !quote) { setError("这项报价缺少金额、可换算的单位或币种，请手动填写实际月费。"); return; }
    setSubscriptions((items) => [...items, {
      id: crypto.randomUUID(), name: row ? `${row.vendor} ${row.product}` : "", monthlyCny: quote?.monthlyCny ?? NaN, quantity: 1, daysUsed: NaN, purpose: "",
      ...(row && quote ? { reference: { page: row.page, fetchedAt: row.fetchedAt, price: `${row.price} / ${row.unit}`, condition: [row.tier, row.condition, row.quota, row.reset].filter(Boolean).join("；"), annual: quote.annual, upfrontCny: quote.upfrontCny } } : {}),
    }]);
  }
  function save() {
    if (!audit) return;
    try { localStorage.setItem(STORAGE_KEY, JSON.stringify({ version: 1, subscriptions, budget: numeric(budget) })); setNotice("订阅清单已保存在此浏览器。"); } catch { setError("浏览器未允许保存，可继续在当前页面试算。"); }
  }
  async function estimate(event: FormEvent) {
    event.preventDefault(); setError(""); setResult(null); setBusy(true);
    const version = ++calculationVersion.current;
    try {
      const response = await request<ApiEstimate>("/api/ledger/cost/estimate", { method: "POST", body: JSON.stringify({ inputTokens: numeric(usage.input), outputTokens: numeric(usage.output), cachedTokens: numeric(usage.cached), exchangeRate: rate, ...Object.fromEntries(Object.entries(priceIds).filter(([, id]) => id).map(([role, id]) => [`${role}Id`, Number(id)])) }) });
      if (version === calculationVersion.current) setResult(response);
    } catch (reason) { if (version === calculationVersion.current) setError(reason instanceof Error ? reason.message : "试算没有完成。"); } finally { setBusy(false); }
  }
  return <InsightLayout title="AI 订阅体检与费用试算" intro="整理每月订阅，按自己的使用量算费用。官网报价与手填费用分别保留。">
    <div className="insight-tabs" role="group" aria-label="试算方式"><button type="button" aria-pressed={tab === "plans"} onClick={() => { setTab("plans"); setError(""); }}>订阅体检</button><button type="button" aria-pressed={tab === "api"} onClick={() => { setTab("api"); setError(""); }}>API 用量试算</button></div>
    {error ? <p className="insight-error" role="alert">{error}</p> : null}
    {notice ? <p className="insight-notice" role="status">{notice}</p> : null}
    <label className="insight-rate">美元换算汇率<input type="number" aria-label="美元换算汇率" min="0.0001" max="100" step="any" value={exchangeRate} onChange={(event) => { exchangeEdited.current = true; setExchangeRate(event.target.value); invalidateEstimate(); }} /><span>1 美元折合人民币；只用于本次换算，已导入的月费保持不变。</span></label>
    {tab === "plans" ? <>
      <section className="insight-panel subscription-import"><h2>我的订阅清单</h2><div className="insight-controls"><label>从官网报价导入<select aria-label="从官网报价导入" value={planId} onChange={(event) => setPlanId(event.target.value)}><option value="">手动填写未收录的订阅</option>{plans.map((row) => <option key={row.id} value={row.id}>{row.vendor} {row.product} · {row.price} / {row.unit || "单位未注明"} · {row.condition || row.tier}</option>)}</select></label><button className="insight-primary" type="button" onClick={addPlan}>添加订阅</button></div>
      {!catalog ? <p className="insight-muted">{error ? "官网报价暂不可用，可以手动填写订阅。" : "正在读取官网报价…"}</p> : !plans.length ? <p className="insight-muted">还没有套餐报价。可手动填写，或<Link to="/collect">先去采集</Link>。</p> : null}
      <div className="subscription-list">{subscriptions.map((item) => <article className="subscription-item" key={item.id}>
        <div className="subscription-fields"><label>订阅名称<input aria-label="订阅名称" value={item.name} maxLength={100} onChange={(event) => updateItem(item.id, { name: event.target.value })} /></label><label>每份月费（元）<input aria-label="每份月费（元）" type="number" min="0" step="any" value={Number.isNaN(item.monthlyCny) ? "" : item.monthlyCny} onChange={(event) => updateItem(item.id, { monthlyCny: numeric(event.target.value) })} /></label><label>份数 / 席位数<input aria-label="份数 / 席位数" type="number" min="1" max="10000" value={Number.isNaN(item.quantity) ? "" : item.quantity} onChange={(event) => updateItem(item.id, { quantity: numeric(event.target.value) })} /></label><label>近一月使用天数<input aria-label="近一月使用天数" type="number" min="0" max="31" value={Number.isNaN(item.daysUsed) ? "" : item.daysUsed} onChange={(event) => updateItem(item.id, { daysUsed: numeric(event.target.value) })} /></label><label>主要用途<input aria-label="主要用途" placeholder="如：论文阅读、编程" value={item.purpose} maxLength={100} onChange={(event) => updateItem(item.id, { purpose: event.target.value })} /></label></div>
        <div className="subscription-foot"><span>{audit?.perDay.find((entry) => entry.id === item.id)?.cny != null ? `每个使用日 ${yuan(audit.perDay.find((entry) => entry.id === item.id)!.cny!)}` : "填写使用天数后显示单日成本"}</span><button type="button" className="insight-text-button" onClick={() => { setSubscriptions((items) => items.filter((entry) => entry.id !== item.id)); setNotice(""); }}>移除 {item.name}</button></div>
        {item.reference ? <details className="insight-evidence"><summary>导入时的官网报价与条件</summary><p>{item.reference.price}；{item.reference.condition || "条件未注明"}</p><p>{item.reference.annual ? `年付参考：每份一次支付 ${yuan(item.reference.upfrontCny)}，月费为摊算值。` : "以上为导入时的参考价，实际支出以填写的月费为准。"}</p><p>{fullTime(item.reference.fetchedAt)} · <a href={item.reference.page} target="_blank" rel="noreferrer">打开官网</a></p></details> : null}
      </article>)}</div>
      {!subscriptions.length ? <p className="insight-empty">添加正在用的订阅，填写费用和使用天数，查看每月支出与重叠用途。</p> : null}
      </section>
      <section className="insight-panel"><div className="insight-section-head"><h2>本月体检</h2><button type="button" className="secondary-button" disabled={!audit} onClick={save}>保存清单到此浏览器</button></div><label className="insight-budget">月预算（元，0 表示不设预算）<input type="number" min="0" step="any" value={budget} onChange={(event) => { setBudget(event.target.value); setNotice(""); }} /></label>
      {auditError ? <p className="insight-error" role="alert">{auditError}</p> : audit ? <><div className="cost-total"><span>每月合计</span><strong>{yuan(audit.totalCny)}</strong><span>按当前清单持续一年约 {yuan(audit.yearlyCny)}</span></div><ul className="audit-findings">{audit.overBudgetCny > 0 ? <li>当前月费超出预算 {yuan(audit.overBudgetCny)}。</li> : numeric(budget) > 0 ? <li>当前月费在预算内。</li> : null}{audit.lowUsage.map((id) => <li key={id}>{subscriptions.find((item) => item.id === id)?.name}：近一月使用不超过 3 天，可在续费前核对是否仍需要。</li>)}{audit.overlapping.map((ids) => <li key={ids.join()}>{ids.map((id) => subscriptions.find((item) => item.id === id)?.name).join("、")}填写了相同用途，可比较实际使用后决定是否同时保留。</li>)}</ul></> : null}
      <p className="insight-muted">体检依据你填写的费用、天数和用途。套餐额度、功能与 API 计费分别核对，不能直接换算为同等服务。</p></section>
    </> : <form onSubmit={(event) => void estimate(event)}>
      <section className="insight-panel"><h2>选择同一模型的报价</h2><label className="insight-wide-label">厂商 / 模型 / 档位<select required aria-label="厂商 / 模型 / 档位" value={group} onChange={(event) => { setGroup(event.target.value); setPriceIds({ input: "", output: "", cached: "" }); invalidateEstimate(); }}><option value="">请选择</option>{[...byGroup].map(([key, { label }]) => <option key={key} value={key}>{label}</option>)}</select></label>
      <div className="api-price-grid">{([['input', '普通输入报价'], ['cached', '缓存读取报价'], ['output', '输出报价']] as const).map(([role, label]) => <label key={role}>{label}<select aria-label={label} value={priceIds[role]} onChange={(event) => { setPriceIds((ids) => ({ ...ids, [role]: event.target.value })); invalidateEstimate(); }}><option value="">用量为 0 时可不选</option>{selectedRows.filter((row) => apiMetric(row) === role).map((row) => <option key={row.id} value={row.id}>{row.price} / {row.unit} · {row.metric} · {row.condition || "条件未注明"}</option>)}</select></label>)}</div>
      <p className="insight-muted">分别核对所选报价的地域、上下文、时段等条件。这里仅计算每百万 token 报价，不含工具调用、缓存写入与存储等额外费用。</p>
      {selectedConditions.length > 1 ? <label className="insight-condition-check"><input type="checkbox" required checked={conditionsConfirmed} onChange={(event) => setConditionsConfirmed(event.target.checked)} /> 所选报价条件不同，我已核对它们适用于同一地域、上下文和时段。</label> : null}
      {Object.values(priceIds).filter(Boolean).map((id) => { const row = selectedRows.find((item) => item.id === Number(id)); const source = catalog?.sources.find((item) => item.id === row?.sourceId); return row ? <CostEvidence key={id} row={row} stale={Boolean(source?.run && source.run.status !== "ok")} /> : null; })}
      {!byGroup.size && catalog ? <p className="insight-empty">还没有可按 token 试算的报价，请<Link to="/collect">先去采集</Link>。</p> : null}
      </section>
      <section className="insight-panel"><h2>每月预计用量</h2><div className="api-price-grid">{([['input', '总输入 token'], ['cached', '其中缓存命中 token'], ['output', '输出 token']] as const).map(([key, label]) => <label key={key}>{label}<input aria-label={label} type="number" min="0" max="1000000000000" step="1" required value={usage[key]} onChange={(event) => { setUsage((current) => ({ ...current, [key]: event.target.value })); invalidateEstimate(); }} /></label>)}</div><p className="insight-muted">总输入包含缓存命中部分；缓存读取按缓存价计算，其余输入按普通输入价计算。</p><button className="insight-primary" type="submit" disabled={busy || !group}>{busy ? "正在试算…" : "计算预计月费"}</button></section>
      {result ? <section className="insight-panel" aria-live="polite"><div className="cost-total"><span>所选 token 计费项预计月费</span><strong>{yuan(result.totalCny)}</strong><span>换算汇率：1 美元 = {result.exchangeRate} 元</span></div><div className="insight-table-wrap"><table className="insight-table"><thead><tr><th>计价项</th><th>月用量</th><th>官网单价</th><th>原币费用</th><th>人民币费用</th></tr></thead><tbody>{result.lines.map((line) => <tr key={line.role}><td>{line.price.metric}</td><td>{line.tokens.toLocaleString()}</td><td>{line.price.price} / {line.price.unit}</td><td>{line.originalCost.toLocaleString("zh-CN", { maximumFractionDigits: 6 })} {line.price.currency || "免费"}</td><td>{yuan(line.cnyCost)}</td></tr>)}</tbody></table></div><p className="insight-muted">每项费用 = 对应用量 ÷ 1,000,000 × 官网单价。试算依据当前所选报价，尚未计入未选择的额外收费项。</p></section> : null}
    </form>}
  </InsightLayout>;
}
