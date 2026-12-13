import { useState } from "react";
import { shanghaiDate } from "@followup/core/text";
import type { SelectedEvidence, TemporalAnswer, TemporalClaim, TemporalPreview } from "@followup/core";

export const basisLabels = { observed: "按系统观测", published: "按公告发布", valid: "按明示生效安排" };
const intentLabels = { changes: "比较区间变化", state: "核对时点状态", events: "查找同期公告" };
export const roles = { baseline: "变化前", end: "状态依据", change: "变化记录", context: "相关原文", scheduled: "未来安排" };
export const observedDay = (item: SelectedEvidence) => shanghaiDate(new Date(item.observedAt));
export const shortDay = (day: string) => day.length === 10 ? `${Number(day.slice(5, 7))}/${Number(day.slice(8))}` : day;
export function citeLabel(e: SelectedEvidence) {
  if (e.price) return `${shortDay(observedDay(e))} 采价`;
  const title = /fix(ed)?|修复/iu.test(e.title) ? "修复" : /release|launch|发布/iu.test(e.title) ? "发布" : "公告";
  return e.publishedAt ? `${shortDay(e.publishedAt)} ${title}` : `${shortDay(observedDay(e))} 采集`;
}

type Selection = { selected: string; open: (id: string) => void };
export function RetrievalProcess({ data, answer, selected, open, busy }: Selection & {
  data: TemporalPreview; answer?: TemporalAnswer; busy: boolean;
}) {
  const [step, setStep] = useState<number | null>(null);
  const { plan, evidence, coverage, process } = data;
  const verified = answer?.generationStatus === "generated";
  const versions = new Set(evidence.map((e) => e.versionId)).size;
  const stages = [
    ["拆解问题", `${plan.topics.length} 个事项`],
    ["筛选证据", process ? `${process.candidates} → ${process.inPeriod} 条` : `${coverage.documentCount} 份文档`],
    ["对齐版本", `${versions} 个版本`],
    ["检查覆盖", `${coverage.covered} / ${coverage.required} 组`],
    ["引用校验", busy ? "等待生成" : verified ? `${answer.claims.length} 条结论` : !answer ? "未完成" : answer.status === "insufficient" ? "证据不足" : "仅检索事实"],
  ];
  const reveal = (ids: string[]) => ids.map((id) => {
    const item = evidence.find((e) => e.id === id);
    return item ? <button type="button" className="temporal-cite" key={id} aria-pressed={selected === id} onClick={() => open(id)}>{citeLabel(item)} · {item.sourceId}</button> : null;
  });
  return <section className="process-panel" aria-label="时序 RAG 检索过程">
    <div className="process-kicker"><b>时序 RAG · 检索过程</b><span>{process ? `${process.strategy === "fts5" ? "FTS5" : "文本匹配"} · 检索 ${process.retrievalMs} ms` : "根据存档还原 · 未保存候选计数"}</span></div>
    <ol className="process-steps">{stages.map(([label, detail], i) => <li key={label}>
      <button type="button" aria-expanded={step === i} aria-controls="process-detail" onClick={() => setStep(i === step ? null : i)}>
        <span>0{i + 1} {label}</span><b>{detail}</b>
      </button>
    </li>)}</ol>
    <div id="process-detail" className="process-detail" hidden={step === null}>
      {step === 0 ? <><p>{plan.entity.vendor} / {plan.entity.name} · {intentLabels[plan.intent]} · {basisLabels[plan.timeBasis]}</p>
        {plan.topics.map((t) => <p key={t.id}><strong>{t.label}</strong> {t.terms.slice(0, 8).join("、")}</p>)}</> : null}
      {step === 1 ? process ? <>
        <p>数据库候选 {process.candidates} → 模型与别名匹配 {process.entities} → 事项与条件匹配 {process.matched} → 时间筛选 {process.inPeriod}。</p>
        <p>候选已按厂商及适用的日期边界预筛。{process.limited ? "候选超过上限，当前只处理部分记录。" : ""}</p>
        {process.excluded.length ? <><b>排除示例</b><ul>{process.excluded.map((item, i) => <li key={i}>{item.label} · {item.reason}</li>)}</ul></> : null}
      </> : <p>当前存档仅保留入选结果。可查看来源、证据组和引用，原筛选数量未知。</p> : null}
      {step === 2 ? <><p>{process ? `选中 ${process.selected} 条记录，同日同版合并 ${process.duplicateCount} 条。` : ""}
        本次引用范围共 {evidence.length} 条记录，来自 {coverage.documentCount} 份文档。</p>
        {evidence.map((item) => <div className="version-row" key={item.id}>{reveal([item.id])}<code>{item.versionId.slice(0, 10)}</code><span>{item.roles.map((role) => roles[role]).join("、")}</span></div>)}
      </> : null}
      {step === 3 ? <>{coverage.groups.map((group) => <div className="version-row" key={group.id}><b>{group.label}</b>
        {group.evidenceIds.length ? reveal(group.evidenceIds) : <span className="uncovered">缺少依据</span>}</div>)}
        <p>覆盖按检索规则统计。覆盖完整仍需核对每条结论与原文。</p></> : null}
      {step === 4 ? <>
        {process?.attempts?.map((attempt, i) => <p key={i}>第 {i + 1} 次 · {{ accepted: "校验通过", rejected: "返回内容未通过校验", unavailable: "模型请求未完成" }[attempt.outcome]} {attempt.reasons.join("；")}</p>)}
        <p>{busy ? "已取得证据，正在等待模型返回。可以先打开下方原文。" : verified ? "已检查引用编号、连续引文、计算来源及数值依据。规则校验不能代替人工事实核对。" :
          !answer ? "本次生成未完成。" : "本次没有通过校验的生成结论。保留检索范围与原文。"}</p>
        {answer?.claims.map((claim, i) => <div key={i} className="version-row"><b>结论 {i + 1} · {claim.quotes.length} 处引文</b>{reveal(claim.evidenceIds)}</div>)}
      </> : null}
    </div>
  </section>;
}

export function EvidenceTimeline({ data, claims, selected, open }: Selection & { data: TemporalPreview; claims?: TemporalClaim[] }) {
  const { evidence, plan } = data;
  if (!evidence.length) return null;
  const events = new Map<string, { date: string; label: string; kind: string; ids: string[] }>();
  function add(date: string, label: string, kind: string, id?: string) {
    if (!date) return;
    const key = [date, label, kind].join("|");
    const event = events.get(key) ?? { date, label, kind, ids: [] };
    if (id) event.ids.push(id);
    events.set(key, event);
  }
  const citations = new Set(claims?.flatMap((claim) => claim.evidenceIds));
  const cited = evidence.filter((e) => citations.has(e.id));
  for (const item of cited.length ? cited : evidence) {
    add(item.publishedAt, /fix(ed)?|修复/iu.test(item.title) ? "修复" : "发布", "published", item.id);
    add(observedDay(item), item.price ? "采价" : "采集", "observed", item.id);
    add(item.validFrom, item.validFrom > plan.stateAt ? "计划生效" : "明示生效", "valid", item.id);
    add(item.validUntil || "", "明示截止", "valid", item.id);
  }
  add(plan.stateAt, "状态日", "state");
  const dates = [...events.entries()].sort((a, b) => a[1].date.localeCompare(b[1].date));
  return <div className="time-rail" role="group" aria-label={cited.length ? "结论引用的发布、采集与生效时间轴" : "发布、采集与生效时间轴"}>
    {dates.map(([key, event]) => {
      const current = event.ids.includes(selected);
      const position = current ? event.ids.indexOf(selected) : 0;
      return event.ids.length ? <button type="button" key={key} data-kind={event.kind}
        aria-pressed={current} title={event.ids.length > 1 ? "重复点击可依次核对当日记录" : "查看该日原文"}
        onClick={() => open(event.ids[current ? (position + 1) % event.ids.length : 0])}>
        <time>{event.date}</time><span>{event.label}{event.ids.length > 1 ? ` · ${current ? (position + 1) + "/" : ""}${event.ids.length}` : ""}</span>
      </button> : <div key={key} data-kind="state"><time>{event.date}</time><span>{event.label}</span></div>;
    })}
  </div>;
}
