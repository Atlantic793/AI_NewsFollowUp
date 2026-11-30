import type { EventType } from "./rows.js";

export interface CardEvent {
  id: number;
  sourceId: string;
  vendor: string;
  type: EventType;
  title: string;
  date: string;
  detail: string;
  url: string;
  excerpt: string;
  brief: string;
  fetchedAt: string;
}

export interface EventCard<T extends CardEvent = CardEvent> {
  id: string;
  vendor: string;
  title: string;
  date: string;
  lastDate: string;
  types: EventType[];
  sources: T[];
  reason: string;
}

type MatchReason = "url" | "title" | "model";

interface PairMatch {
  matched: boolean;
  reason?: MatchReason;
}

interface ParsedUrl {
  identity: string;
  base: string;
  isSpecificEvent: boolean;
}

interface ModelIdentity {
  family: string;
  version: string;
  variant: string;
}

const TYPE_FAMILY: Record<EventType, string> = {
  release: "announcement",
  news: "announcement",
  status: "status",
  incident: "incident",
  cn_access: "cn_access",
};

const TRACKING_QUERY_KEYS = new Set([
  "fbclid",
  "gclid",
  "dclid",
  "msclkid",
  "mc_cid",
  "mc_eid",
  "igshid",
  "_ga",
  "vero_id",
]);

const GENERIC_URL_PATHS = new Set([
  "announcements",
  "blog",
  "change-log",
  "changes",
  "changelog",
  "feed",
  "incident",
  "incidents",
  "index",
  "index.html",
  "news",
  "overview",
  "release-notes",
  "release_notes",
  "rss",
  "status",
  "updates",
]);

const TITLE_STOP_WORDS = new Set([
  "a", "an", "and", "anthropic", "for", "from", "google", "in", "is", "it",
  "microsoft", "of", "openai", "the", "to", "with",
]);

const ACTION_PATTERNS: ReadonlyArray<readonly [string, RegExp]> = [
  ["incident", /\b(outage|incident|downtime|disruption|degraded|recovery)\b|故障|宕机|中断|事故|恢复/iu],
  ["pricing", /\b(pric(?:e|es|ing)|costs?|billing|rate limit)\b|价格|定价|降价|涨价|计费|费率/iu],
  ["benchmark", /\b(benchmark(?:s|ing)?|leaderboard|score|ranking|performance test)\b|基准|跑分|榜单|排名|性能测试/iu],
  ["policy", /\b(policy|terms of service|terms|restriction|ban(?:ned)?)\b|政策|条款|限制|封禁|禁用/iu],
  ["update", /\b(updat(?:e|es|ed|ing)|upgrad(?:e|es|ed|ing)|improv(?:e|es|ed|ement))\b|更新|升级|改进|新增/iu],
  ["release", /\b(releas(?:e|es|ed|ing)|launch(?:es|ed|ing)?|introduc(?:e|es|ed|ing)|unveil(?:s|ed|ing)?|announc(?:e|es|ed|ement)|debut(?:s|ed)?|available)\b|发布|推出|上线|开放|亮相|面世|开源/iu],
];

const MODEL_PATTERNS: ReadonlyArray<{ family: string; pattern: RegExp }> = [
  {
    family: "claude",
    pattern: /\bclaude[\s-]*(?:(sonnet|opus|haiku)[\s-]*)?(?:v|version[\s-]*)?(\d+(?:\.\d+)*)(?:[\s-]*(sonnet|opus|haiku|mini|pro))?\b/giu,
  },
  {
    family: "gpt",
    pattern: /\bgpt[\s-]*(?:v|version[\s-]*)?(\d+(?:\.\d+)*[a-z]?)(?:[\s-]*(mini|nano|pro|turbo|thinking|codex(?:-max)?))?\b/giu,
  },
  {
    family: "gemini",
    pattern: /\bgemini[\s-]*(?:v|version[\s-]*)?(\d+(?:\.\d+)*)(?:[\s-]*(flash(?:-lite)?|pro|ultra|nano))?\b/giu,
  },
  {
    family: "deepseek",
    pattern: /\bdeepseek[\s-]*(?:v|version[\s-]*)?((?:\d+(?:\.\d+)*|r\d+)(?:-\d{4,8})?)(?:[\s-]*(chat|coder|reasoner))?\b/giu,
  },
  {
    family: "qwen",
    pattern: /\bqwen[\s-]*(?:v|version[\s-]*)?(\d+(?:\.\d+)*)(?:[\s-]*(coder|plus|turbo|max|\d+(?:x\d+)?b(?:-a\d+b)?))?\b/giu,
  },
  {
    family: "llama",
    pattern: /\bllama[\s-]*(?:v|version[\s-]*)?(\d+(?:\.\d+)*)(?:[\s-]*(instruct|vision|guard))?\b/giu,
  },
  {
    family: "grok",
    pattern: /\bgrok[\s-]*(?:v|version[\s-]*)?(\d+(?:\.\d+)*)(?:[\s-]*(mini|fast))?\b/giu,
  },
  {
    family: "mistral",
    pattern: /\bmistral[\s-]*(?:v|version[\s-]*)?(\d+(?:\.\d+)*)(?:[\s-]*(large|small|nemo|codestral))?\b/giu,
  },
  {
    family: "command",
    pattern: /\bcommand[\s-]*(?:v|version[\s-]*)?(\d+(?:\.\d+)*)(?:[\s-]*(r|light|nightly))?\b/giu,
  },
  {
    family: "kimi",
    pattern: /\bkimi[\s-]*(k\d+(?:\.\d+)*)(?:[\s-]*(thinking|instruct))?\b/giu,
  },
  {
    family: "glm",
    pattern: /\bglm[\s-]*(\d+(?:\.\d+)*)(?:[\s-]*(airx|air|flash|plus|coder))?\b/giu,
  },
];

function normalizeText(value: string): string {
  return value.normalize("NFKC").toLocaleLowerCase("en-US").trim();
}

function dateKey(value: string): string {
  const trimmed = value.trim();
  const isoDate = /^(\d{4}-\d{2}-\d{2})(?:$|[T\s])/u.exec(trimmed);
  return isoDate?.[1] ?? trimmed;
}

function vendorKey(value: string): string {
  return normalizeText(value).replace(/\s+/gu, " ");
}

function titleKey(value: string): string {
  return normalizeText(value).replace(/[^\p{L}\p{N}]+/gu, "");
}

function parseEventUrl(value: string): ParsedUrl | null {
  if (!value.trim()) return null;

  try {
    const parsed = new URL(value.trim());
    const queryEntries = [...parsed.searchParams.entries()]
      .filter(([key]) => !key.toLocaleLowerCase("en-US").startsWith("utm_")
        && !TRACKING_QUERY_KEYS.has(key.toLocaleLowerCase("en-US")))
      .sort(([leftKey, leftValue], [rightKey, rightValue]) => (
        leftKey.localeCompare(rightKey) || leftValue.localeCompare(rightValue)
      ));

    const pathname = parsed.pathname.replace(/\/+$/u, "") || "/";
    const query = new URLSearchParams();
    for (const [key, queryValue] of queryEntries) query.append(key, queryValue);

    const base = parsed.protocol.toLocaleLowerCase("en-US") + "//"
      + parsed.host.toLocaleLowerCase("en-US") + pathname
      + (queryEntries.length ? "?" + query.toString() : "");
    const hash = parsed.hash;
    const finalPathSegment = pathname.split("/").filter(Boolean).at(-1)?.toLocaleLowerCase("en-US") ?? "";
    const pathSegmentWithoutExtension = finalPathSegment.replace(/\.(?:md|markdown|xml|html?|json)$/u, "");
    const isGenericPath = pathname === "/"
      || GENERIC_URL_PATHS.has(finalPathSegment)
      || GENERIC_URL_PATHS.has(pathSegmentWithoutExtension);

    return {
      identity: base + hash,
      base,
      isSpecificEvent: Boolean(hash) || !isGenericPath,
    };
  } catch {
    return null;
  }
}

function hasDifferentAnchors(left: CardEvent, right: CardEvent): boolean {
  const leftUrl = parseEventUrl(left.url);
  const rightUrl = parseEventUrl(right.url);
  return Boolean(leftUrl && rightUrl && leftUrl.base === rightUrl.base
    && (leftUrl.identity !== leftUrl.base || rightUrl.identity !== rightUrl.base)
    && leftUrl.identity !== rightUrl.identity);
}

function titleTokens(value: string): Set<string> {
  const normalized = normalizeText(value);
  const matches = normalized.match(/[\u3400-\u9fff]+|[a-z0-9]+/gu) ?? [];
  const tokens = new Set<string>();

  for (const match of matches) {
    if (/^[\u3400-\u9fff]+$/u.test(match)) {
      const chars = [...match];
      if (chars.length === 1) tokens.add(chars[0]!);
      for (let index = 0; index < chars.length - 1; index += 1) {
        tokens.add(chars[index]! + chars[index + 1]!);
      }
    } else if (!TITLE_STOP_WORDS.has(match)) {
      tokens.add(match);
    }
  }
  return tokens;
}

function hasHighTitleMatch(left: string, right: string): boolean {
  const leftKey = titleKey(left);
  const rightKey = titleKey(right);
  if (leftKey && leftKey === rightKey) return true;

  const leftTokens = titleTokens(left);
  const rightTokens = titleTokens(right);
  if (!leftTokens.size || !rightTokens.size) return false;

  let overlap = 0;
  for (const token of leftTokens) if (rightTokens.has(token)) overlap += 1;
  const union = leftTokens.size + rightTokens.size - overlap;
  return overlap >= 2 && overlap / union >= 0.68;
}

function actions(value: string): Set<string> {
  const found = new Set<string>();
  for (const [action, pattern] of ACTION_PATTERNS) {
    if (pattern.test(value)) found.add(action);
  }
  return found;
}

function modelIdentities(value: string): ModelIdentity[] {
  const normalized = normalizeText(value);
  const identities: ModelIdentity[] = [];

  for (const { family, pattern } of MODEL_PATTERNS) {
    pattern.lastIndex = 0;
    for (const match of normalized.matchAll(pattern)) {
      const first = match[1] ?? "";
      const second = match[2] ?? "";
      const third = match[3] ?? "";
      const version = family === "claude" ? second : first;
      const variant = family === "claude" ? (first || third) : second;
      if (version) identities.push({ family, version, variant });
    }
  }

  for (const match of normalized.matchAll(/\bo[\s-]*(\d+)(?:[\s-]*(pro|mini))?\b/giu)) {
    identities.push({ family: "openai-o", version: match[1] ?? "", variant: match[2] ?? "" });
  }

  const unique = new Map<string, ModelIdentity>();
  for (const identity of identities) {
    unique.set(identity.family + ":" + identity.version + ":" + identity.variant, identity);
  }
  return [...unique.values()].sort((left, right) => (
    left.family.localeCompare(right.family)
    || left.version.localeCompare(right.version)
    || left.variant.localeCompare(right.variant)
  ));
}

function modelConflict(left: readonly ModelIdentity[], right: readonly ModelIdentity[]): boolean {
  if (!left.length || !right.length) return false;

  const sameFamily = left.flatMap((leftModel) => right
    .filter((rightModel) => rightModel.family === leftModel.family)
    .map((rightModel) => [leftModel, rightModel] as const));
  if (!sameFamily.length) return true;

  return sameFamily.some(([leftModel, rightModel]) => (
    leftModel.version !== rightModel.version
    || leftModel.variant !== rightModel.variant
  ));
}

function sameVersionModel(left: readonly ModelIdentity[], right: readonly ModelIdentity[]): boolean {
  return left.some((leftModel) => right.some((rightModel) => (
    leftModel.family === rightModel.family
    && leftModel.version === rightModel.version
    && leftModel.variant === rightModel.variant
  )));
}

function parameterSizes(title: string): string {
  const sizes = normalizeText(title).match(/\b\d+(?:\.\d+)?(?:x\d+(?:\.\d+)?)?b(?:-a\d+(?:\.\d+)?b)?\b/gu) ?? [];
  return [...new Set(sizes)].sort().join("|");
}

function pairMatch(left: CardEvent, right: CardEvent): PairMatch {
  if (vendorKey(left.vendor) !== vendorKey(right.vendor)) return { matched: false };
  if (dateKey(left.date) !== dateKey(right.date)) return { matched: false };
  if (TYPE_FAMILY[left.type] !== TYPE_FAMILY[right.type]) return { matched: false };
  if (hasDifferentAnchors(left, right)) return { matched: false };

  const leftModels = modelIdentities(left.title);
  const rightModels = modelIdentities(right.title);
  if (modelConflict(leftModels, rightModels)) return { matched: false };
  if ((leftModels.length || rightModels.length) && parameterSizes(left.title) !== parameterSizes(right.title)) return { matched: false };

  const leftActions = actions(left.title);
  const rightActions = actions(right.title);
  if (leftActions.size && rightActions.size
    && ![...leftActions].some((action) => rightActions.has(action))) {
    return { matched: false };
  }

  const leftUrl = parseEventUrl(left.url);
  const rightUrl = parseEventUrl(right.url);
  if (left.sourceId.trim() !== right.sourceId.trim()
    && leftUrl && rightUrl && leftUrl.isSpecificEvent && rightUrl.isSpecificEvent
    && leftUrl.identity === rightUrl.identity) {
    return { matched: true, reason: "url" };
  }

  if (hasHighTitleMatch(left.title, right.title)) return { matched: true, reason: "title" };

  const leftAction = leftActions.size === 1 ? [...leftActions][0] : "";
  const rightAction = rightActions.size === 1 ? [...rightActions][0] : "";
  if (sameVersionModel(leftModels, rightModels) && leftAction && leftAction === rightAction
    && leftAction === "release") {
    return { matched: true, reason: "model" };
  }

  return { matched: false };
}

function stableEventKey(event: CardEvent): string {
  const url = parseEventUrl(event.url)?.identity ?? event.url.trim();
  return JSON.stringify([
    event.sourceId.trim(),
    vendorKey(event.vendor),
    event.type,
    dateKey(event.date),
    titleKey(event.title),
    event.detail.trim(),
    url,
    event.excerpt.trim(),
    event.brief.trim(),
  ]);
}

function compareEvents(left: CardEvent, right: CardEvent): number {
  return stableEventKey(left).localeCompare(stableEventKey(right))
    || normalizeText(left.title).localeCompare(normalizeText(right.title))
    || left.url.localeCompare(right.url);
}

function hashText(value: string): string {
  let first = 0x811c9dc5;
  let second = 0x9e3779b9;
  for (const char of value) {
    const codePoint = char.codePointAt(0) ?? 0;
    first = Math.imul(first ^ codePoint, 0x01000193) >>> 0;
    second = Math.imul(second ^ codePoint, 0x85ebca6b) >>> 0;
  }
  return "event-" + first.toString(16).padStart(8, "0") + second.toString(16).padStart(8, "0");
}

function compareCards(left: EventCard, right: EventCard): number {
  return right.date.localeCompare(left.date)
    || vendorKey(left.vendor).localeCompare(vendorKey(right.vendor))
    || titleKey(left.title).localeCompare(titleKey(right.title))
    || left.id.localeCompare(right.id);
}

export function groupEventCards<T extends CardEvent>(events: readonly T[]): EventCard<T>[] {
  const sortedEvents = [...events].sort(compareEvents);
  const clusters: T[][] = [];

  for (const event of sortedEvents) {
    const candidateIndices = clusters
      .map((cluster, index) => ({ cluster, index }))
      .filter(({ cluster }) => cluster.every((member) => pairMatch(event, member).matched));

    if (candidateIndices.length === 1) {
      candidateIndices[0]!.cluster.push(event);
      candidateIndices[0]!.cluster.sort(compareEvents);
      continue;
    }

    if (candidateIndices.length > 1) {
      const combined = candidateIndices.flatMap(({ cluster }) => cluster);
      const allCompatible = combined.every((member, index) => (
        combined.slice(index + 1).every((other) => pairMatch(member, other).matched)
      )) && combined.every((member) => pairMatch(event, member).matched);

      if (allCompatible) {
        const merged = [...combined, event].sort(compareEvents);
        const remove = new Set(candidateIndices.map(({ index }) => index));
        const next = clusters.filter((_cluster, index) => !remove.has(index));
        next.push(merged);
        next.sort((left, right) => compareEvents(left[0]!, right[0]!));
        clusters.splice(0, clusters.length, ...next);
        continue;
      }
    }

    clusters.push([event]);
    clusters.sort((left, right) => compareEvents(left[0]!, right[0]!));
  }

  const typeOrder: EventType[] = ["release", "news", "status", "incident", "cn_access"];
  return clusters.map((sources) => {
    const orderedSources = [...sources].sort(compareEvents);
    const representative = [...orderedSources].sort((left, right) => (
      right.title.trim().length - left.title.trim().length
      || compareEvents(left, right)
    ))[0]!;

    const dates = orderedSources.map((source) => dateKey(source.date)).sort();
    const date = dates[0] ?? "";
    const types = [...new Set(orderedSources.map((source) => source.type))]
      .sort((left, right) => typeOrder.indexOf(left) - typeOrder.indexOf(right));

    const reasons = new Set<MatchReason>();
    for (let leftIndex = 0; leftIndex < orderedSources.length; leftIndex += 1) {
      for (let rightIndex = leftIndex + 1; rightIndex < orderedSources.length; rightIndex += 1) {
        const match = pairMatch(orderedSources[leftIndex]!, orderedSources[rightIndex]!);
        if (match.reason) reasons.add(match.reason);
      }
    }

    let reason: string;
    if (orderedSources.length === 1) {
      reason = "单条记录，保留原始来源。";
    } else if (reasons.has("url")) {
      reason = "同厂商、同日期，且来源指向同一条具体事件链接。";
    } else if (reasons.has("model")) {
      reason = "同厂商、同日期，明确型号或版本与发布动作一致。";
    } else {
      reason = "同厂商、同日期，标题高度相似。";
    }

    return {
      id: hashText(JSON.stringify(orderedSources.map(stableEventKey).sort())),
      vendor: representative.vendor,
      title: representative.title,
      date,
      lastDate: dates.at(-1) ?? date,
      types,
      sources: orderedSources,
      reason,
    };
  }).sort(compareCards);
}
