import { createHash } from "node:crypto";
import type { Hono } from "hono";
import { bad } from "../http-error.js";
import type { EventView, PriceView, RankView } from "./store.js";

export interface ModelHistoryChoice {
  sourceId: string;
  column: "price" | "rank";
  vendor: string;
  sourceLabel: string;
  name: string;
  kind: string;
  org?: string;
  lastSeenAt?: string;
}

export interface ArchiveEvent extends EventView {
  archiveId: number;
  firstSeenAt: string;
  lastSeenAt: string;
  active: boolean;
}

export interface EventIndexEntry {
  vendor: string;
  title: string;
  detail: string;
  brief: string;
  lastSeenAt: string;
}

export interface ProfileStore {
  profileVersion?(): string;
  prices(): PriceView[];
  ranks(): RankView[];
  historyChoices(): ModelHistoryChoice[];
  modelAliases(): Array<{ profileId: string; alias: string }>;
  addModelAlias(profileId: string, alias: string): void;
  removeModelAlias(profileId: string, alias: string): void;
  eventIndex(): EventIndexEntry[];
  eventLibrary(options: {
    q?: string;
    vendor?: string;
    type?: string;
    from?: string;
    to?: string;
    limit?: number;
    offset?: number;
    names?: string[];
  }): { items: ArchiveEvent[]; total: number; limit: number; offset: number; vendors: string[] };
}

export interface ModelSummary {
  id: string;
  name: string;
  vendor: string;
  aliases: string[];
  priceCount: number;
  rankCount: number;
  eventCount: number;
  lastSeenAt: string;
}

interface MutableProfile extends ModelSummary {
  vendorKey: string;
  nameKey: string;
  scope: "model" | "rank";
  prices: PriceView[];
  ranks: RankView[];
  history: ModelHistoryChoice[];
}

interface ProfileData {
  profiles: MutableProfile[];
  byId: Map<string, MutableProfile>;
  aliasOwners: Map<string, MutableProfile[]>;
  exact: Map<string, MutableProfile[]>;
  matchers: Array<{ pattern: RegExp; owners: MutableProfile[] }>;
  eventsIndexed: boolean;
  sorted?: MutableProfile[];
}

const GENERIC_MODEL_NAMES = new Set([
  "basic", "business", "enterprise", "free", "max", "mini", "plus", "premium", "pro", "standard", "starter", "team", "ultra",
]);
const GENERIC_ALIASES = new Set([
  ...GENERIC_MODEL_NAMES,
  "api", "chat", "chatgpt", "claude", "deepseek", "gemini", "gpt", "llama", "model", "openai", "opus", "qwen",
]);
const ALIAS_MAX_LENGTH = 120;
const EVENT_PAGE_SIZE = 500;

/** 名称只按大小写和空白折叠；标点及版本号有意保留。 */
function normalizeName(value: string): string {
  return value.trim().replace(/\s+/gu, " ").toLocaleLowerCase("en-US");
}

function displayName(value: string): string {
  return value.trim().replace(/\s+/gu, " ");
}

function makeId(scope: MutableProfile["scope"], vendor: string, name: string): string {
  return createHash("sha256").update(scope + "\0" + normalizeName(vendor) + "\0" + normalizeName(name)).digest("hex");
}

function validModelName(value: string): boolean {
  const key = normalizeName(value);
  const length = Array.from(key).length;
  return Boolean(key) && key.length <= 300 && (length >= 3 || /^o[1-9]\d*$/u.test(key)) && !GENERIC_MODEL_NAMES.has(key);
}

function labelOrder(left: string, right: string): number {
  return left.localeCompare(right, "en", { sensitivity: "variant" });
}

function chooseLabel(current: string, candidate: string): string {
  if (current === candidate) return current;
  if (!current) return displayName(candidate);
  const next = displayName(candidate);
  return labelOrder(next, current) < 0 ? next : current;
}

function addProfile(
  data: ProfileData,
  scope: MutableProfile["scope"],
  vendor: string,
  name: string,
): MutableProfile | null {
  const vendorLabel = displayName(vendor);
  const modelLabel = displayName(name);
  if (!vendorLabel || !validModelName(modelLabel)) return null;
  const vendorKey = normalizeName(vendorLabel);
  const nameKey = normalizeName(modelLabel);
  const id = makeId(scope, vendorLabel, modelLabel);
  const existing = data.byId.get(id);
  if (existing) {
    existing.vendor = chooseLabel(existing.vendor, vendorLabel);
    existing.name = chooseLabel(existing.name, modelLabel);
    return existing;
  }
  const profile: MutableProfile = {
    id,
    name: modelLabel,
    vendor: vendorLabel,
    vendorKey,
    nameKey,
    scope,
    aliases: [],
    priceCount: 0,
    rankCount: 0,
    eventCount: 0,
    lastSeenAt: "",
    prices: [],
    ranks: [],
    history: [],
  };
  data.byId.set(id, profile);
  const namesakes = data.exact.get(nameKey) ?? [];
  namesakes.push(profile);
  data.exact.set(nameKey, namesakes);
  data.profiles.push(profile);
  return profile;
}

function addHistory(profile: MutableProfile, choice: ModelHistoryChoice): void {
  if (!profile.history.some((item) => item.sourceId === choice.sourceId && item.column === choice.column && item.name === choice.name)) {
    profile.history.push(choice);
  }
}

function makeProfileData(): ProfileData {
  return { profiles: [], byId: new Map(), aliasOwners: new Map(), exact: new Map(), matchers: [], eventsIndexed: false };
}

function aliasesByName(data: ProfileData, name: string): MutableProfile[] {
  return data.aliasOwners.get(normalizeName(name)) ?? [];
}

function attachAliases(data: ProfileData, aliases: readonly { profileId: string; alias: string }[]): void {
  for (const profile of data.profiles) profile.aliases = [];
  data.aliasOwners.clear();
  for (const item of aliases) {
    const profile = data.byId.get(item.profileId);
    const key = normalizeName(item.alias);
    if (!profile || !key || profile.nameKey === key) continue;
    const owners = data.aliasOwners.get(key) ?? [];
    if (!owners.some((owner) => owner.id === profile.id)) owners.push(profile);
    data.aliasOwners.set(key, owners);
    if (!profile.aliases.some((alias) => normalizeName(alias) === key)) profile.aliases.push(item.alias);
  }
  for (const profile of data.profiles) profile.aliases.sort(labelOrder);
}

function uniqueProfile(matches: MutableProfile[]): MutableProfile | null {
  return matches.length === 1 ? matches[0] : null;
}

function orgMatchesProfile(org: string, profile: MutableProfile): boolean {
  return normalizeName(org) === profile.vendorKey;
}

function resolveApiProfile(data: ProfileData, name: string, org = ""): MutableProfile | null {
  const exact = (data.exact.get(normalizeName(name)) ?? []).filter((profile) => profile.scope === "model");
  const candidates = exact.length
    ? exact
    : aliasesByName(data, name).filter((profile) => profile.scope === "model");
  if (org.trim()) return uniqueProfile(candidates.filter((profile) => orgMatchesProfile(org, profile)));
  return uniqueProfile(candidates);
}

function resolveRankProfile(data: ProfileData, name: string, vendor: string): MutableProfile | null {
  const vendorKey = normalizeName(vendor);
  const exact = (data.exact.get(normalizeName(name)) ?? []).filter((profile) => profile.scope === "rank")
    .filter((profile) => profile.vendorKey === vendorKey);
  if (exact.length) return uniqueProfile(exact);
  const aliases = aliasesByName(data, name).filter((profile) => profile.scope === "rank" && profile.vendorKey === vendorKey);
  return uniqueProfile(aliases);
}

function profileRankVendor(row: RankView): string {
  return displayName(row.org) || displayName(row.board) || "排行榜";
}

function historyRankVendor(choice: ModelHistoryChoice): string {
  return displayName(choice.org ?? "") || displayName(choice.sourceLabel) || displayName(choice.vendor) || "排行榜";
}

function historyApiVendor(choice: ModelHistoryChoice): string {
  return displayName(choice.vendor);
}

function trackLastSeen(profile: MutableProfile, value: string): void {
  if (!value) return;
  const currentDate = Date.parse(profile.lastSeenAt);
  const candidateDate = Date.parse(value);
  if (!profile.lastSeenAt || (Number.isFinite(candidateDate) && (!Number.isFinite(currentDate) || candidateDate > currentDate)) || (!Number.isFinite(candidateDate) && value > profile.lastSeenAt)) {
    profile.lastSeenAt = value;
  }
}

// 每个库只保留当前版本。问答只用身份和别名，首次打开档案时才补齐事件计数。
const cache = new WeakMap<ProfileStore, { version: string; data: ProfileData }>();

function buildProfiles(store: ProfileStore, includeEvents = false): ProfileData {
  const version = store.profileVersion?.();
  const cached = cache.get(store);
  const data = version && cached?.version === version ? cached.data : collectProfiles(store);
  if (version && data !== cached?.data) cache.set(store, { version, data });
  if (includeEvents && !data.eventsIndexed) {
    indexEvents(data, store.eventIndex());
    data.eventsIndexed = true;
  }
  return data;
}

function collectProfiles(store: ProfileStore): ProfileData {
  const data = makeProfileData();
  const prices = store.prices();
  const ranks = store.ranks();
  const choices = store.historyChoices();
  const aliases = store.modelAliases();

  for (const row of prices) {
    if (row.kind !== "api") continue;
    const profile = addProfile(data, "model", row.vendor, row.product);
    if (profile) profile.prices.push(row);
  }
  for (const choice of choices) {
    if (choice.column !== "price" || choice.kind !== "api") continue;
    const profile = addProfile(data, "model", historyApiVendor(choice), choice.name);
    if (profile) {
      addHistory(profile, choice);
      trackLastSeen(profile, choice.lastSeenAt ?? "");
    }
  }

  // API 档案先确定后，显式别名可帮助把不同写法的榜单行归到唯一 API 模型。
  attachAliases(data, aliases);
  for (const choice of choices) {
    if (choice.column !== "rank" || !validModelName(choice.name)) continue;
    const api = resolveApiProfile(data, choice.name, choice.org ?? "");
    const profile = api ?? addProfile(data, "rank", historyRankVendor(choice), choice.name);
    if (profile) {
      addHistory(profile, choice);
      trackLastSeen(profile, choice.lastSeenAt ?? "");
    }
  }
  attachAliases(data, aliases);

  for (const row of ranks) {
    if (!validModelName(row.model)) continue;
    const api = resolveApiProfile(data, row.model, row.org);
    const rankVendor = profileRankVendor(row);
    const profile = api ?? resolveRankProfile(data, row.model, rankVendor) ?? addProfile(data, "rank", rankVendor, row.model);
    if (profile) profile.ranks.push(row);
  }
  attachAliases(data, aliases);

  for (const profile of data.profiles) {
    profile.priceCount = profile.prices.length;
    profile.rankCount = profile.ranks.length;
    for (const row of profile.prices) trackLastSeen(profile, row.fetchedAt);
    for (const row of profile.ranks) trackLastSeen(profile, row.fetchedAt);
  }
  return data;
}

function profileNames(profile: MutableProfile): string[] {
  return [...new Set([profile.name, ...profile.aliases].map(displayName).filter(Boolean))];
}

function eventText(event: EventIndexEntry | ArchiveEvent): string {
  return event.vendor + " " + event.title + " " + event.detail + " " + event.brief;
}

function matchedProfiles(data: ProfileData, event: EventIndexEntry | ArchiveEvent): MutableProfile[] {
  const text = normalizeName(eventText(event));
  if (!data.matchers.length) {
    const names = new Set([...data.exact.keys(), ...data.aliasOwners.keys()]);
    for (const key of names) {
      const owners = [...new Set([...(data.exact.get(key) ?? []), ...(data.aliasOwners.get(key) ?? [])])];
      data.matchers.push({ pattern: namePattern(key), owners });
    }
  }
  const matches = new Set<MutableProfile>();
  for (const { pattern, owners } of data.matchers) {
    if (!pattern.test(text)) continue;
    if (owners.length === 1) {
      for (const profile of owners) matches.add(profile);
      continue;
    }
    const disambiguated = owners.filter((profile) => namePattern(profile.vendorKey).test(text));
    if (disambiguated.length === 1 || disambiguated.length === owners.length) {
      for (const profile of disambiguated) matches.add(profile);
    }
  }
  return [...matches];
}

function namePattern(key: string): RegExp {
  const escaped = key.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  return new RegExp("(?:^|[^A-Za-z0-9_.-])" + escaped + "(?=$|[^A-Za-z0-9_.-])", "iu");
}

function indexEvents(data: ProfileData, events: readonly EventIndexEntry[]): void {
  for (const event of events) {
    for (const profile of matchedProfiles(data, event)) {
      profile.eventCount += 1;
      trackLastSeen(profile, event.lastSeenAt);
    }
  }
}

function summary(profile: MutableProfile): ModelSummary {
  return {
    id: profile.id,
    name: profile.name,
    vendor: profile.vendor,
    aliases: [...profile.aliases],
    priceCount: profile.priceCount,
    rankCount: profile.rankCount,
    eventCount: profile.eventCount,
    lastSeenAt: profile.lastSeenAt,
  };
}

function sortedProfiles(profiles: readonly MutableProfile[]): MutableProfile[] {
  return [...profiles].sort((left, right) => left.vendor.localeCompare(right.vendor, "zh-CN") || left.name.localeCompare(right.name, "zh-CN") || left.id.localeCompare(right.id));
}

function jsonObject(body: unknown): Record<string, unknown> {
  if (!body || typeof body !== "object" || Array.isArray(body)) throw bad(400, "BODY_INVALID", "请求内容必须是 JSON 对象。");
  return body as Record<string, unknown>;
}

async function readJsonObject(request: { json(): Promise<unknown> }): Promise<Record<string, unknown>> {
  const body = await request.json().catch(() => { throw bad(400, "BODY_INVALID", "请求内容必须是 JSON 对象。"); });
  return jsonObject(body);
}

function validatedAlias(value: unknown): string {
  if (typeof value !== "string") throw bad(400, "ALIAS_INVALID", "别名必须是文本。");
  const alias = displayName(value);
  const key = normalizeName(alias);
  const length = Array.from(alias).length;
  if (!key || (length < 3 && !/^o[1-9]\d*$/u.test(key)) || length > ALIAS_MAX_LENGTH || !/[\p{L}\p{N}]/u.test(alias) || hasControlCharacters(alias)) {
    throw bad(400, "ALIAS_INVALID", "别名需为 3 至 120 个字符，并包含字母或数字。");
  }
  if (GENERIC_ALIASES.has(key)) throw bad(400, "ALIAS_GENERIC", "请使用包含具体版本的模型名称作为别名。");
  return alias;
}

function versionTokens(value: string): string[] {
  return value.toLocaleLowerCase("en-US").match(/(?:^|[^\p{L}\p{N}])v?\d+(?:\.\d+){0,3}[a-z]{0,2}(?=$|[^\p{L}\p{N}])/gu)?.map((token) => token.replace(/^[^\p{L}\p{N}]/u, "")) ?? [];
}

function aliasVersionCompatible(profileName: string, alias: string): boolean {
  const modelVersions = versionTokens(profileName);
  const aliasVersions = versionTokens(alias);
  if (!modelVersions.length && !aliasVersions.length) return true;
  if (!modelVersions.length || !aliasVersions.length) return false;
  return modelVersions.join("|") === aliasVersions.join("|");
}

function aliasConflict(data: ProfileData, aliases: readonly { profileId: string; alias: string }[], target: MutableProfile, alias: string): void {
  const key = normalizeName(alias);
  const ownName = target.nameKey === key;
  if (ownName) throw bad(400, "ALIAS_REDUNDANT", "别名与模型原名相同。");
  const officialOwners = data.profiles.filter((profile) => profile.nameKey === key);
  if (officialOwners.some((profile) => profile.id !== target.id && (profile.scope === "model" || profile.vendorKey !== target.vendorKey))) {
    throw bad(409, "ALIAS_CONFLICT", "这个别名已对应其他模型名称。");
  }
  if (officialOwners.some((profile) => profile.id === target.id)) {
    throw bad(400, "ALIAS_REDUNDANT", "别名与模型原名相同。");
  }
  const otherAlias = aliases.find((item) => normalizeName(item.alias) === key && item.profileId !== target.id);
  if (otherAlias) throw bad(409, "ALIAS_CONFLICT", "这个别名已属于其他模型档案。");
  if (!aliasVersionCompatible(target.name, alias)) throw bad(400, "ALIAS_VERSION_INVALID", "别名必须保留模型版本，不能连接不同版本或整个模型系列。");
}

function eventNames(profile: MutableProfile): string[] {
  return profileNames(profile);
}

function profileEvents(store: ProfileStore, data: ProfileData, profile: MutableProfile): ArchiveEvent[] {
  const names = eventNames(profile);
  const found: ArchiveEvent[] = [];
  let offset = 0;
  let total = Number.POSITIVE_INFINITY;
  while (offset < total) {
    const page = store.eventLibrary({ names, limit: EVENT_PAGE_SIZE, offset });
    total = Number.isFinite(page.total) && page.total > 0 ? page.total : 0;
    if (!page.items.length) break;
    found.push(...page.items);
    offset += page.items.length;
  }
  const seen = new Set<number>();
  return found.filter((event) => {
    if (seen.has(event.archiveId)) return false;
    seen.add(event.archiveId);
    return matchedProfiles(data, event).some((match) => match.id === profile.id);
  }).sort((left, right) => right.lastSeenAt.localeCompare(left.lastSeenAt) || right.date.localeCompare(left.date) || left.archiveId - right.archiveId);
}

function queryValue(value: string | undefined, name: string, maxLength: number): string {
  const result = value?.trim() ?? "";
  if (result.length > maxLength || hasControlCharacters(result)) throw bad(400, name.toUpperCase() + "_INVALID", "查询条件无效。");
  return result;
}

function hasControlCharacters(value: string): boolean {
  return [...value].some((character) => character.charCodeAt(0) < 32 || character.charCodeAt(0) === 127);
}

function matchesQuery(profile: MutableProfile, query: string): boolean {
  if (!query) return true;
  const haystack = normalizeName([profile.name, profile.vendor, profile.aliases.join(" ")].join(" "));
  return haystack.includes(normalizeName(query));
}

function modelNotFound(): never {
  throw bad(404, "MODEL_NOT_FOUND", "没有这个模型档案。");
}

/** 与模型档案复用同一身份和别名，供历史问答选择实体。 */
export function temporalEntities(store: ProfileStore) {
  const data = buildProfiles(store);
  data.sorted ??= sortedProfiles(data.profiles);
  return data.sorted.map(({ id, name, vendor, aliases }) => ({ id, name, vendor, aliases: [...aliases] }));
}

export function mountModels(app: Hono, store: ProfileStore): void {
  app.get("/api/ledger/models", (c) => {
    const query = queryValue(c.req.query("q"), "query", 200);
    const vendor = queryValue(c.req.query("vendor"), "vendor", 120);
    const data = buildProfiles(store, true);
    const vendors = [...new Set(data.profiles.map((profile) => profile.vendor))].sort((left, right) => left.localeCompare(right, "zh-CN"));
    const selected = sortedProfiles(data.profiles.filter((profile) => (!vendor || normalizeName(profile.vendor) === normalizeName(vendor)) && matchesQuery(profile, query)));
    return c.json({ models: selected.map(summary), vendors });
  });

  app.get("/api/ledger/models/:id", (c) => {
    const data = buildProfiles(store, true);
    const profile = data.byId.get(c.req.param("id"));
    if (!profile) modelNotFound();
    const events = profileEvents(store, data, profile);
    const model = { ...summary(profile), eventCount: events.length };
    return c.json({
      model,
      prices: [...profile.prices],
      ranks: [...profile.ranks],
      events,
      history: [...profile.history]
        .sort((left, right) => left.sourceLabel.localeCompare(right.sourceLabel, "zh-CN") || left.name.localeCompare(right.name, "zh-CN") || left.sourceId.localeCompare(right.sourceId))
        .map(({ sourceId, name, column, sourceLabel }) => ({ sourceId, name, column, sourceLabel })),
      aliases: [...profile.aliases],
    });
  });

  app.post("/api/ledger/models/:id/aliases", async (c) => {
    const body = await readJsonObject(c.req);
    const data = buildProfiles(store);
    const profile = data.byId.get(c.req.param("id"));
    if (!profile) modelNotFound();
    const alias = validatedAlias(body.alias);
    const currentAliases = store.modelAliases();
    aliasConflict(data, currentAliases, profile, alias);
    if (currentAliases.some((item) => item.profileId === profile.id && normalizeName(item.alias) === normalizeName(alias))) {
      const existing = currentAliases.find((item) => item.profileId === profile.id && normalizeName(item.alias) === normalizeName(alias));
      return c.json({ ok: true, alias: existing?.alias ?? alias });
    }
    store.addModelAlias(profile.id, alias);
    return c.json({ ok: true, alias });
  });

  app.delete("/api/ledger/models/:id/aliases/:alias", (c) => {
    const data = buildProfiles(store);
    const profile = data.byId.get(c.req.param("id"));
    if (!profile) modelNotFound();
    const alias = validatedAlias(c.req.param("alias"));
    const stored = store.modelAliases().find((item) => item.profileId === profile.id && normalizeName(item.alias) === normalizeName(alias));
    if (!stored) throw bad(404, "ALIAS_NOT_FOUND", "这个模型档案没有该别名。");
    store.removeModelAlias(profile.id, stored.alias);
    return c.json({ ok: true });
  });
}
