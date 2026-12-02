import type { AppDeps } from "../types.js";

const PAGE_CACHE_MAX_ENTRIES = 64;
const PAGE_CACHE_MAX_BYTES = 32 * 1024 * 1024;
const README_CACHE_MAX_ENTRIES = 64;
const README_CACHE_MAX_BYTES = 8 * 1024 * 1024;
export const DEFAULT_HUGGING_FACE_README_TTL_MS = 6 * 60 * 60 * 1_000;

export interface CachedPage {
  body: string;
  contentType: string;
  finalUrl: string;
  etag: string;
  lastModified: string;
}

interface TimedBody {
  body: string;
  bytes: number;
  expiresAt: number;
}

interface CacheState {
  dataDir: string;
  pages: Map<string, CachedPage>;
  pageBytes: number;
  readmes: Map<string, TimedBody>;
  readmeBytes: number;
}

const states = new WeakMap<AppDeps, CacheState>();

export function getCachedPage(deps: AppDeps, key: string): CachedPage | undefined {
  const state = cacheState(deps);
  const value = state.pages.get(key);
  if (!value) return undefined;
  touch(state.pages, key, value);
  return value;
}

export function setCachedPage(deps: AppDeps, key: string, value: CachedPage): void {
  const state = cacheState(deps);
  const bytes = Buffer.byteLength(value.body, "utf8");
  if (bytes > PAGE_CACHE_MAX_BYTES) return;
  const previous = state.pages.get(key);
  if (previous) state.pageBytes -= Buffer.byteLength(previous.body, "utf8");
  state.pages.delete(key);
  state.pages.set(key, value);
  state.pageBytes += bytes;
  while (state.pages.size > PAGE_CACHE_MAX_ENTRIES || state.pageBytes > PAGE_CACHE_MAX_BYTES) {
    const oldest = state.pages.entries().next().value as [string, CachedPage] | undefined;
    if (!oldest) break;
    state.pages.delete(oldest[0]);
    state.pageBytes -= Buffer.byteLength(oldest[1].body, "utf8");
  }
}

export function getCachedHubReadme(deps: AppDeps, modelId: string): { hit: boolean; body: string } {
  const state = cacheState(deps);
  const entry = state.readmes.get(modelId);
  if (!entry) return { hit: false, body: "" };
  if (entry.expiresAt <= Date.now()) {
    state.readmes.delete(modelId);
    state.readmeBytes -= entry.bytes;
    return { hit: false, body: "" };
  }
  touch(state.readmes, modelId, entry);
  return { hit: true, body: entry.body };
}

export function setCachedHubReadme(deps: AppDeps, modelId: string, body: string): void {
  const state = cacheState(deps);
  const bytes = Buffer.byteLength(body, "utf8");
  if (bytes > README_CACHE_MAX_BYTES) return;
  const previous = state.readmes.get(modelId);
  if (previous) state.readmeBytes -= previous.bytes;
  const entry = { body, bytes, expiresAt: Date.now() + Math.max(0, deps.huggingFaceReadmeTtlMs ?? DEFAULT_HUGGING_FACE_README_TTL_MS) };
  state.readmes.delete(modelId);
  state.readmes.set(modelId, entry);
  state.readmeBytes += bytes;
  while (state.readmes.size > README_CACHE_MAX_ENTRIES || state.readmeBytes > README_CACHE_MAX_BYTES) {
    const oldest = state.readmes.entries().next().value as [string, TimedBody] | undefined;
    if (!oldest) break;
    state.readmes.delete(oldest[0]);
    state.readmeBytes -= oldest[1].bytes;
  }
}

function cacheState(deps: AppDeps): CacheState {
  const dataDir = deps.dataDir;
  let state = states.get(deps);
  if (!state || state.dataDir !== dataDir) {
    state = { dataDir, pages: new Map(), pageBytes: 0, readmes: new Map(), readmeBytes: 0 };
    states.set(deps, state);
  }
  return state;
}

function touch<Value>(entries: Map<string, Value>, key: string, value: Value): void {
  entries.delete(key);
  entries.set(key, value);
}
