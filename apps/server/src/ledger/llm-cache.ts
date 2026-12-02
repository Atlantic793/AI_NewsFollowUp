import { createHash } from "node:crypto";
import path from "node:path";
import type { AppDeps } from "../types.js";
import type { Completion } from "./deepseek.js";
import { readLlmConfig } from "./llm-config.js";

const SUCCESS_TTL_MS = 6 * 60 * 60 * 1_000;
const FAILURE_TTL_MS = 30 * 1_000;
const CACHE_LIMIT = 128;
const PRICE_PROMPT_VERSION = "price-gaps-v1";

interface Entry {
  expiresAt: number;
  result: Completion;
  pending: boolean;
  promise: Promise<Completion>;
}

interface CacheState {
  dataDir: string;
  entries: Map<string, Entry>;
}

const caches = new WeakMap<AppDeps, CacheState>();

/** 只缓存价目补充；键覆盖来源、整页 hash、提示版本和模型凭据身份。 */
export async function cachedPriceCompletion(
  deps: AppDeps,
  sourceId: string,
  body: string,
  system: string,
  user: string,
  request: () => Promise<Completion>,
): Promise<Completion> {
  const config = readLlmConfig();
  if (!config.apiKey) return request();
  const dataDir = path.resolve(deps.dataDir);
  const state = cacheFor(deps, dataDir);
  const pageHash = sha256(body);
  const promptHash = sha256(`${PRICE_PROMPT_VERSION}\0${system}\0${user}`);
  const key = JSON.stringify([
    dataDir,
    sourceId,
    pageHash,
    config.baseUrl,
    config.model,
    sha256(config.apiKey),
    promptHash,
  ]);
  const now = Date.now();
  const existing = state.entries.get(key);
  if (existing && (existing.pending || existing.expiresAt > now)) {
    touch(state.entries, key, existing);
    return existing.promise;
  }
  if (existing) state.entries.delete(key);

  const configuredCapacity = deps.llmCacheEntries ?? CACHE_LIMIT;
  const capacity = Number.isFinite(configuredCapacity) ? Math.max(1, Math.min(512, Math.floor(configuredCapacity))) : CACHE_LIMIT;
  if (!reserveSlot(state.entries, capacity)) return request();

  const entry: Entry = {
    expiresAt: Number.POSITIVE_INFINITY,
    result: { ok: false, value: null, error: "" },
    pending: true,
    promise: Promise.resolve({ ok: false, value: null, error: "" }),
  };
  entry.promise = request().then((result) => {
    entry.result = result;
    entry.pending = false;
    const ttl = Math.max(0, result.ok ? deps.llmCacheTtlMs ?? SUCCESS_TTL_MS : deps.llmFailureCacheTtlMs ?? FAILURE_TTL_MS);
    entry.expiresAt = Date.now() + ttl;
    if (ttl === 0 && state.entries.get(key) === entry) state.entries.delete(key);
    return result;
  }, () => {
    const failure: Completion = { ok: false, value: null, error: "模型没有返回可用结果" };
    entry.result = failure;
    entry.pending = false;
    entry.expiresAt = Date.now() + Math.max(0, deps.llmFailureCacheTtlMs ?? FAILURE_TTL_MS);
    return failure;
  });
  state.entries.set(key, entry);
  return entry.promise;
}

function cacheFor(deps: AppDeps, dataDir: string): CacheState {
  let state = caches.get(deps);
  if (!state || state.dataDir !== dataDir) {
    state = { dataDir, entries: new Map() };
    caches.set(deps, state);
  }
  return state;
}

function reserveSlot(entries: Map<string, Entry>, limit: number): boolean {
  if (entries.size < limit) return true;
  for (const [key, entry] of entries) {
    if (entry.pending) continue;
    entries.delete(key);
    return true;
  }
  return false;
}

function touch(entries: Map<string, Entry>, key: string, entry: Entry): void {
  entries.delete(key);
  entries.set(key, entry);
}

function sha256(value: string): string {
  return createHash("sha256").update(value).digest("hex");
}
