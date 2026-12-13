import { createHash } from "node:crypto";
import type { SelectedEvidence, TemporalCalculation, TemporalCoverage, TemporalEvidence, TemporalPlan, TemporalTopic, TemporalProcess } from "@followup/core";
import { normalizeModel, type TemporalStore } from "./store.js";
import { dayEnd, dayOf, dayStart, publicationBounds } from "./time.js";

export interface Retrieval { evidence: SelectedEvidence[]; calculations: TemporalCalculation[]; coverage: TemporalCoverage; warnings: string[]; corpusVersion: string; process?: TemporalProcess }
const compareTime = (a: TemporalEvidence, b: TemporalEvidence) => a.observedAt.localeCompare(b.observedAt) || a.id.localeCompare(b.id);
// 额度、重置规则或实际条款变化后仍展示两份原文，但不能直接把差额解释为同条件调价。
const keyOf = (e: TemporalEvidence) => e.kind === "price"
  ? JSON.stringify([e.sourceId, e.factKey, e.price?.currency, e.price?.unit, e.price?.condition, e.price?.quota, e.price?.reset ?? ""])
  : e.documentId;

export function retrieveEvidence(store: TemporalStore, plan: TemporalPlan): Retrieval {
  const started = performance.now();
  const status = store.indexInfo();
  const corpusVersion = String(status.generation);
  const names = [plan.entity.name, ...plan.entity.aliases];
  const variants = [...new Set(names.flatMap((name) => [name, name.replaceAll("-", " ")]))];
  const source = store.candidates(variants, plan.entity.vendor, plan);
  const pool = source.items.filter((e) => e.kind === "price" ? names.some((name) => normalizeModel(name) === normalizeModel(e.product)) : names.some((name) => mentionsVisible(name, `${e.title}\n${e.excerpt.replace(/\]\([^)]*\)/gu, "]").replace(/https?:\/\/\S+/gu, "")}`))).sort(compareTime);
  const matched = new Set<string>(), inPeriod = new Set<string>();
  const lastBatches = new Map<string, string>();
  const selected = new Map<string, SelectedEvidence>();
  const wanted: TemporalCoverage["groups"] = [];
  const calculations: TemporalCalculation[] = [];
  const warnings: string[] = [];
  const topicSelections = new Map<TemporalTopic, string[]>();
  const choose = (e: TemporalEvidence, role: SelectedEvidence["roles"][number], topic: TemporalTopic) => {
    const entry = selected.get(e.id) ?? { ...e, roles: [], topics: [] };
    if (!entry.roles.includes(role)) entry.roles.push(role);
    if (!entry.topics.includes(topic)) entry.topics.push(topic);
    selected.set(e.id, entry);
    const ids = topicSelections.get(topic) ?? [];
    if (!ids.includes(e.id)) ids.push(e.id);
    topicSelections.set(topic, ids);
  };

  for (const topic of plan.topics) {
    const fts = topic.id === "updates" ? new Set<string>() : store.keywordMatches(topic.terms);
    const relevant = pool.filter((e) => e.kind !== "rank" && (e.kind === "price" ? topic.id === "price" && priceMatches(e, plan) || topic.id === "limits" && Boolean(e.price?.quota) : topic.id === "updates" || store.textMatches(e, topic.terms, fts)));
    const groups = new Map<string, TemporalEvidence[]>();
    for (const e of relevant) {
      matched.add(e.id);
      // 历史观测不能使用目标区间之后的快照。明确生效条款允许以现有资料回看，但标为条款依据。
      if (plan.timeBasis === "published") {
        const [first, last] = publicationBounds(e.publishedAt);
        if (!first || last < plan.from || first > plan.to) continue;
      } else if (Date.parse(e.observedAt) >= dayEnd(plan.to) && !(plan.timeBasis === "valid" && e.validFrom && e.validFrom <= plan.to)) continue;
      inPeriod.add(e.id);
      const key = keyOf(e);
      const bucket = groups.get(key) ?? [];
      bucket.push(e);
      groups.set(key, bucket);
    }
    const baselines: string[] = [], ends: string[] = [], contexts: string[] = [];
    for (const rows of groups.values()) {
      const timeOf = (e: TemporalEvidence) => plan.timeBasis === "valid" && e.validFrom ? dayStart(e.validFrom) : Date.parse(e.observedAt);
      const ordered = [...rows].sort((a, b) => timeOf(a) - timeOf(b) || compareTime(a, b));
      const baselineRows = ordered.filter((e) => (!e.validFrom || e.validFrom <= plan.from) && (!e.validUntil || e.validUntil >= plan.from));
      // 优先使用区间前的观测；首日才开始采样时保留最早记录，不把当天末值当成变化前值。
      const before = baselineRows.filter((e) => timeOf(e) < dayStart(plan.from)).at(-1) ?? baselineRows.find((e) => timeOf(e) < dayEnd(plan.from));
      const end = ordered.filter((e) => (!e.validFrom || e.validFrom <= plan.stateAt) && (!e.validUntil || e.validUntil >= plan.stateAt) && timeOf(e) < dayEnd(plan.stateAt)).at(-1);
      if (before && plan.intent !== "events") { choose(before, "baseline", topic.id); baselines.push(before.id); }
      if (end && plan.intent !== "events") {
        choose(end, "end", topic.id);
        if (end.kind === "price" && !lastBatches.has(end.sourceId)) lastBatches.set(end.sourceId, store.latestBatch(end.sourceId, new Date(dayEnd(plan.stateAt)).toISOString()));
        const batch = lastBatches.get(end.sourceId);
        if (batch && batch > end.observedAt) warnings.push(`${end.title} 在较新的完整快照中没有对应条目；保留此前记录，不视为当前已确认报价。`);
        else if (plan.intent === "state" || !before || end.observedAt > before.observedAt || end.validFrom && end.validFrom > plan.from) ends.push(end.id);
        if (dayOf(end.observedAt) < plan.stateAt) warnings.push(`${end.title} 最近可用观测为 ${dayOf(end.observedAt)}，与状态日期 ${plan.stateAt} 有间隔。`);
      }
      let previousVersion = before?.versionId ?? "";
      for (const e of rows) {
        const observedDay = dayOf(e.observedAt);
        const [eventFirst, eventLast] = publicationBounds(e.publishedAt || observedDay);
        const isContext = e.kind === "event" && (eventLast >= plan.from && eventFirst <= plan.to || e.validFrom && e.validFrom >= plan.from && e.validFrom <= plan.to);
        const isChange = observedDay >= plan.from && observedDay <= plan.to && e.versionId !== previousVersion;
        if (e.validFrom > plan.stateAt && observedDay <= plan.to) { choose(e, "scheduled", topic.id); contexts.push(e.id); }
        else if (isContext || isChange) { choose(e, e.kind === "event" ? "context" : "change", topic.id); contexts.push(e.id); }
        previousVersion = e.versionId;
      }
      if (before?.price && end?.price && before.id !== end.id && before.versionId !== end.versionId && before.price.amount !== null && end.price.amount !== null && ends.includes(end.id)) {
        const delta = round(end.price.amount - before.price.amount);
        calculations.push({ id: createHash("sha256").update(before.id + end.id).digest("hex").slice(0, 16), label: `${end.product} · ${end.price.tier} · ${end.price.metric} · ${end.price.condition || "原文未注明附加条件"}`, before: before.price.amount, after: end.price.amount, delta, percent: before.price.amount === 0 ? null : round(delta / before.price.amount * 100), currency: end.price.currency, unit: end.price.unit, evidenceIds: [before.id, end.id] });
      }
    }
    const addGroup = (period: string, label: string, ids: string[]) => wanted.push({ id: `${topic.id}:${period}`, label: `${topic.label}：${label}`, evidenceIds: [...new Set(ids)] });
    if (plan.intent === "events") addGroup("events", "所问时期的相关文档", contexts);
    else if (plan.intent === "state") addGroup("state", "状态日期的适用记录", ends);
    else { addGroup("before", "变化前记录", baselines); addGroup("after", "较后的记录或生效条款", ends); }
    if (plan.timeBasis === "valid" || /生效|effective/iu.test(plan.query)) {
      addGroup("valid", "原文明示的生效依据", [...selected.values()].filter((e) => e.topics.includes(topic.id) && Boolean(e.validFrom)).map((e) => e.id));
    }
  }

  // 同一天相同版本的重跑共用一条上下文，仍保留角色和底层观测身份。
  const representatives = new Map<string, SelectedEvidence>(), remap = new Map<string, string>();
  for (const e of selected.values()) {
    const key = e.versionId + ":" + dayOf(e.observedAt), previous = representatives.get(key);
    if (!previous) { representatives.set(key, e); remap.set(e.id, e.id); }
    else { remap.set(e.id, previous.id); previous.roles = [...new Set([...previous.roles, ...e.roles])]; previous.topics = [...new Set([...previous.topics, ...e.topics])]; }
  }
  for (const [topic, ids] of topicSelections) topicSelections.set(topic, [...new Set(ids.map((id) => remap.get(id)!))]);
  for (const group of wanted) group.evidenceIds = [...new Set(group.evidenceIds.map((id) => remap.get(id)!))];
  for (const calculation of calculations) calculation.evidenceIds = calculation.evidenceIds.map((id) => remap.get(id)!) as [string, string];
  // 先在每个事项内按文档交替，再按事项交替；大量报价档位不能挤掉独立公告与限制文档。
  for (const [topic, ids] of topicSelections) {
    const documents = new Map<string, string[]>();
    for (const id of ids) { const doc = selected.get(id)!.documentId; documents.set(doc, [...(documents.get(doc) ?? []), id]); }
    const balanced: string[] = [];
    for (let i = 0; i < Math.max(0, ...[...documents.values()].map((items) => items.length)); i++) {
      for (const items of documents.values()) if (items[i]) balanced.push(items[i]);
    }
    topicSelections.set(topic, balanced);
  }
  const order: string[] = [];
  for (let i = 0; i < Math.max(0, ...[...topicSelections.values()].map((ids) => ids.length)); i++) {
    for (const ids of topicSelections.values()) if (ids[i] && !order.includes(ids[i])) order.push(ids[i]);
  }
  const evidence = order.slice(0, 16).map((id) => selected.get(id)!);
  const included = new Set(evidence.map((e) => e.id));
  const groups = wanted.map((group) => ({ ...group, evidenceIds: group.evidenceIds.filter((id) => included.has(id)) }));
  const truncated = source.truncated || order.length > evidence.length;
  if (truncated) warnings.push("相关证据超过本次上下文上限，本次返回部分结果；可缩短区间或限定计价项。");
  const failures = store.failures([...new Set(evidence.map((e) => e.sourceId))], new Date(dayStart(plan.from)).toISOString(), new Date(dayEnd(plan.to)).toISOString());
  if (failures) warnings.push(`所问区间相关来源有 ${failures} 次未成功采集，不能将缺测解释为没有变化。`);
  if (plan.timeBasis === "valid" && evidence.some((e) => !e.validFrom)) warnings.push("部分历史记录没有明确生效日期，只能作为观测或上下文依据；有效时间以引用中的明示条款为准。");
  if (evidence.length) warnings.push("记录之间未采样的时段可能存在短暂调整；回答以保存的观测和原文条款为依据。");
  const coverage = { required: groups.length, covered: groups.filter((g) => g.evidenceIds.length).length, groups, missing: groups.filter((g) => !g.evidenceIds.length).map((g) => g.label), documentCount: new Set(evidence.map((e) => e.documentId)).size, observationDays: [...new Set(evidence.map((e) => dayOf(e.observedAt)))].sort(), truncated };
  const excluded = pool.filter((e) => !inPeriod.has(e.id)).slice(0, 4).map((e) => ({
    label: e.price ? [e.product, e.price.tier, e.price.metric, e.price.condition].filter(Boolean).join(" · ") : e.title,
    reason: matched.has(e.id) ? "时间不符" : e.price ? "计价项、档位或条件不符" : "未命中所问事项",
  }));
  const process: TemporalProcess = {
    strategy: status.searchMode, candidates: source.items.length, entities: pool.length,
    matched: matched.size, inPeriod: inPeriod.size, selected: selected.size,
    duplicateCount: selected.size - representatives.size, limited: source.truncated,
    excluded, retrievalMs: Math.round(performance.now() - started),
  };
  return { evidence, process, calculations: calculations.filter((c) => c.evidenceIds.every((id) => included.has(id))), coverage, warnings: [...new Set(warnings)], corpusVersion };
}

function mentionsVisible(name: string, text: string): boolean {
  const pattern = name.split(/[\s_-]+/u).map((part) => part.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")).join("[\\s_-]+");
  return new RegExp("(?:^|[^a-z0-9_.-])" + pattern + "(?=$|[^a-z0-9_.-])", "iu").test(text);
}
function priceMatches(e: TemporalEvidence, plan: TemporalPlan): boolean {
  const p = e.price!;
  const query = plan.query.split(/再核对|再查询/u).at(-1)!;
  if (/标准|standard/iu.test(query) && !/标准|standard/iu.test(p.tier)) return false;
  if (/低谷|off.?peak/iu.test(query) && !/低谷|off.?peak/iu.test(p.condition)) return false;
  if (/高峰|\bpeak\b/iu.test(query) && !/高峰|\bpeak\b/iu.test(p.condition)) return false;
  if (/短上下文|不超过\s*272K|≤\s*272K/iu.test(query) && !/短上下文|≤\s*272K/iu.test(p.condition)) return false;
  if (/长上下文/iu.test(query) && !/长上下文/iu.test(p.condition)) return false;
  const metrics: RegExp[] = [];
  const hit = /缓存命中(?!与未命中)|cache hit/iu.test(query), miss = /未命中|cache miss/iu.test(query);
  if (hit || /命中与未命中/u.test(query)) metrics.push(/缓存命中|缓存读取|cache hit/iu);
  if (miss) metrics.push(/未命中|cache miss/iu);
  if (/缓存写入|cache write/iu.test(query)) metrics.push(/缓存写入|cache write/iu);
  if (/输入|input/iu.test(query) && !miss && !hit && !/命中与未命中/u.test(query) || /输入[、，,和及与]/u.test(query)) metrics.push(/^(?:文本\/图像\/视频输入|文本\/图像输入|文本输入|输入|input)$/iu);
  if (/输出|output/iu.test(query)) metrics.push(/输出|output/iu);
  if (/active rate|活跃会话/iu.test(query)) metrics.push(/active/iu);
  if (/standby rate|待机/iu.test(query)) metrics.push(/standby/iu);
  return !metrics.length || metrics.some((metric) => metric.test(p.metric));
}
function round(n: number): number { return Number(n.toFixed(8)); }
