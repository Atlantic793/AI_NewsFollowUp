import { createHash } from "node:crypto";
import { appendFile, mkdir, readFile, writeFile } from "node:fs/promises";
import path from "node:path";
import { SOURCES, clean, displayMoneyText, extract, hubBlurb, isLoginWall, pathAllowed, shanghaiDate, shanghaiStamp, type CleanedSet, type ColumnKind, type Extracted, type HotDraft, type Rejected, type SourceDef } from "@followup/core";
import type { AppDeps } from "../types.js";
import { assist } from "./assist.js";
import { assessSnapshot } from "./quality.js";
import { getCachedHubReadme, getCachedPage, setCachedHubReadme, setCachedPage, type CachedPage } from "./fetch-cache.js";
import type { LedgerStore, RunRecord } from "./store.js";

const GAP_MS = 2_000;
const DEFAULT_CONCURRENCY = 3;
const MAX_CONCURRENCY = 8;
const DEFAULT_MAX_RESPONSE_BYTES = 8 * 1024 * 1024;
const MAX_RESPONSE_BYTES = 32 * 1024 * 1024;
const MAX_HUGGING_FACE_READMES = 25;
const AGENT = "AI_NewsFollowUp/0.2 (course data-collection project)";

export interface RunProgress {
  done: number;
  total: number;
  current: string;
}

/** 并发跑选中的来源；同一个网站两次请求开始之间至少隔 GAP_MS。 */
export async function runLedger(deps: AppDeps, store: LedgerStore, ids: readonly string[] | null, onStep: (progress: RunProgress) => void): Promise<void> {
  const diffCursor = store.latestDiffId();
  const enabled = new Map(store.sources().map((source) => [source.id, source.enabled]));
  const sources = SOURCES.filter((source) => (ids ? ids.includes(source.id) : enabled.get(source.id)));
  const hostGate: HostGate = { lastStart: new Map(), queue: new Map() };
  const robotsCache = new Map<string, Promise<RobotsResult>>();
  const active = new Set<string>();
  let next = 0;
  let done = 0;
  let firstError: unknown;
  let failed = false;
  const total = sources.length;
  const emit = () => onStep({ done, total, current: [...active].join(", ") });
  const worker = async () => {
    while (true) {
      const source = sources[next];
      if (!source) return;
      next += 1;
      active.add(source.id);
      emit();
      const started = performance.now();
      try {
        const record = await capture(deps, store, source, hostGate, robotsCache);
        record.run.durationMs = Math.round(performance.now() - started);
        store.recordRun(record.run, record.rejected);
      } catch (error) {
        if (!failed) firstError = error;
        failed = true;
      } finally {
        active.delete(source.id);
        done += 1;
        emit();
      }
    }
  };
  const concurrency = Math.min(total, boundedConcurrency(deps));
  await Promise.all(Array.from({ length: concurrency }, () => worker()));
  if (failed) throw firstError;
  await writeDigests(deps, store, sources, diffCursor).catch(() => { throw new Error("采集已完成，但本地简报写入失败。请检查数据目录的可写权限。"); });
  onStep({ done: total, total, current: "" });
}

function boundedConcurrency(deps: AppDeps): number {
  const configured = deps.collectionConcurrency ?? DEFAULT_CONCURRENCY;
  return Number.isFinite(configured) ? Math.max(1, Math.min(MAX_CONCURRENCY, Math.floor(configured))) : DEFAULT_CONCURRENCY;
}

interface Captured {
  run: RunRecord;
  rejected: Rejected[];
}

async function capture(deps: AppDeps, store: LedgerStore, source: SourceDef, hostGate: HostGate, robotsCache: Map<string, Promise<RobotsResult>>): Promise<Captured> {
  const startedAt = shanghaiStamp(deps.now());
  const day = shanghaiDate(deps.now());
  const run: RunRecord = {
    sourceId: source.id, startedAt, status: "failed", httpStatus: null, error: "", bytes: 0, hash: "", rawPath: "",
    extracted: 0, cleaned: 0, stored: 0, changed: 0, rejected: 0, reasons: {},
    llmDrafts: 0, llmKept: 0, llmDropped: 0,
  };
  const finish = (status: RunRecord["status"], error: string, failureKind: RunRecord["failureKind"] = "parse"): Captured => ({ run: { ...run, status, error, failureKind }, rejected: [] });

  if (source.needs === "kaggle" && !deps.kaggle) return finish("skipped", "没有配置 Kaggle 凭据：在项目根目录 .env 写 KAGGLE_USERNAME 和 KAGGLE_KEY", "credentials");
  const target = new URL(source.url);
  const robots = await robotsFor(deps, target, hostGate, robotsCache);
  if (robots.unreadable) return finish("skipped", robots.unreadable, "network");
  if (!robots.allowed(`${target.pathname}${target.search}`)) return finish("skipped", "robots.txt 不允许抓这个路径", "policy");

  await waitHost(hostGate, target.host, deps);
  const credentials = source.needs === "kaggle" ? deps.kaggle : null;
  const page = await fetchText(deps, source.url, credentials, `source:${source.id}:${source.url}:${credentialIdentity(credentials)}`);
  run.httpStatus = page.status;
  if (!page.ok) return finish("failed", page.error, page.failureKind ?? (page.status === null || page.status === 408 || page.status === 429 || page.status >= 500 ? "network" : "access"));
  if (new URL(page.finalUrl).host !== target.host) return finish("failed", `跳到了别的网站：${new URL(page.finalUrl).host}`, "access");

  run.bytes = Buffer.byteLength(page.body, "utf8");
  run.hash = createHash("sha256").update(page.body).digest("hex");
  run.rawPath = await saveRaw(deps.dataDir, source.id, run.hash, page.contentType, page.body);
  if (isLoginWall(page.body)) return { run: { ...run, status: "没抽出", error: keptLine(store, source, "页面像登录墙，没有正文，不交给模型") }, rejected: [] };

  let extracted: Extracted;
  try {
    extracted = extract(source, page.body);
  } catch (error) {
    return finish("没抽出", keptLine(store, source, `解析失败：${error instanceof Error ? error.message : String(error)}`));
  }
  run.extracted = extracted.drafts.length;
  if (source.parser === "hf_trending" && extracted.column === "hot") {
    extracted = { column: "hot", drafts: await attachHubCards(deps, extracted.drafts, target.host, robots, hostGate) };
  }

  const cleaned: CleanedSet = clean(source, extracted, day);
  for (const row of cleaned.rows) row.provenance = { extraction: "rule", modelFields: [], brief: "unknown" };
  run.cleaned = cleaned.rows.length;
  run.rejected = cleaned.rejected.length;
  for (const item of cleaned.rejected) run.reasons[item.reason] = (run.reasons[item.reason] ?? 0) + 1;

  const previous = store.snapshot(source);
  let set: CleanedSet = cleaned;
  try {
    const assisted = await assist(deps, source, page.body, cleaned, previous);
    set = assisted.set;
    run.llmDrafts = assisted.drafts;
    run.llmKept = assisted.kept;
    run.llmDropped = assisted.dropped;
    if (assisted.note) run.error = assisted.note;
  } catch {
    set = cleaned;
  }

  if (set.rows.length === 0) {
    const why = run.error || (extracted.drafts.length === 0 ? "页面里没有找到这一栏要的表或条目" : `抽到 ${extracted.drafts.length} 条，全部没通过清洗`);
    return { run: { ...run, status: "没抽出", error: keptLine(store, source, why) }, rejected: cleaned.rejected };
  }
  const concerns = assessSnapshot(previous, set);
  if (concerns.length) {
    const review = store.stageReview(source, set, startedAt, { hash: run.hash, rawPath: run.rawPath }, concerns);
    return { run: { ...run, status: "没抽出", failureKind: "parse", error: `${concerns.join("；")}。${review.status === "ignored" ? "该候选已忽略" : "已送入变化核验工作台"}，上次成功的行还留着` }, rejected: cleaned.rejected };
  }
  const unchanged = source.column === "price" && store.lastSuccessfulHash(source.id) === run.hash;
  run.changed = store.replace(source, set, startedAt, unchanged);
  run.stored = set.rows.length;
  return { run: { ...run, status: "ok", error: run.error }, rejected: cleaned.rejected };
}

interface RobotsResult {
  unreadable: string;
  allowed: (pathAndQuery: string) => boolean;
}

interface HostGate {
  lastStart: Map<string, number>;
  queue: Map<string, Promise<void>>;
}

/** RFC 9309：robots.txt 404 之类当作不限制；5xx 或连不上当作暂时全站不许抓。 */
async function robotsFor(deps: AppDeps, target: URL, hostGate: HostGate, cache: Map<string, Promise<RobotsResult>>): Promise<RobotsResult> {
  let pending = cache.get(target.origin);
  if (!pending) {
    pending = (async () => {
      await waitHost(hostGate, target.host, deps);
      const response = await fetchText(deps, `${target.origin}/robots.txt`, null);
      const unreadable = response.status === null || response.status === 408 || response.status === 429 || response.status >= 500 ? "robots.txt 读不到，按规范这一轮先不抓" : "";
      const body = response.ok && !/html/i.test(response.contentType) ? response.body : "";
      return { unreadable, allowed: (pathAndQuery: string) => pathAllowed(body, pathAndQuery) };
    })();
    cache.set(target.origin, pending);
  }
  return pending;
}

async function attachHubCards(deps: AppDeps, drafts: readonly HotDraft[], host: string, robots: RobotsResult, hostGate: HostGate): Promise<HotDraft[]> {
  const head = drafts.slice(0, MAX_HUGGING_FACE_READMES);
  const rest = drafts.slice(MAX_HUGGING_FACE_READMES);
  const next = [...head];
  let cursor = 0;
  const worker = async () => {
    while (true) {
      const index = cursor;
      const draft = head[index];
      if (!draft) return;
      cursor += 1;
      if (!/^[\w.-]+\/[\w.-]+$/.test(draft.title)) continue;
      const pathName = `/${draft.title.split("/").map((part) => encodeURIComponent(part)).join("/")}/raw/main/README.md`;
      if (!robots.allowed(pathName)) continue;

      let markdown = getCachedHubReadme(deps, draft.title);
      if (!markdown.hit) {
        await waitHost(hostGate, host, deps);
        const page = await fetchText(deps, `https://${host}${pathName}`, null, `hf-readme:${draft.title}`);
        let sameHost = false;
        try {
          sameHost = new URL(page.finalUrl).host === host;
        } catch {
          sameHost = false;
        }
        if (page.ok && sameHost) {
          setCachedHubReadme(deps, draft.title, page.body);
          markdown = { hit: true, body: page.body };
        }
      }
      const blurb = markdown.hit ? hubBlurb(markdown.body) : "";
      if (blurb) next[index] = { ...draft, summary: blurb, excerpt: blurb };
    }
  };
  if (head.length > 0) await worker();
  return [...next, ...rest];
}

async function waitHost(gate: HostGate, host: string, deps: AppDeps): Promise<void> {
  const previous = gate.queue.get(host) ?? Promise.resolve();
  let unlock!: () => void;
  const turn = new Promise<void>((resolve) => { unlock = resolve; });
  gate.queue.set(host, turn);
  await previous;
  try {
    const configuredGap = deps.gapMs ?? GAP_MS;
    const gap = Number.isFinite(configuredGap) ? Math.max(0, configuredGap) : GAP_MS;
    const now = performance.now();
    const delay = gap - (now - (gate.lastStart.get(host) ?? Number.NEGATIVE_INFINITY));
    if (delay > 0) await new Promise((resolve) => setTimeout(resolve, delay));
    gate.lastStart.set(host, performance.now());
  } finally {
    unlock();
    if (gate.queue.get(host) === turn) gate.queue.delete(host);
  }
}

interface Fetched {
  ok: boolean;
  status: number | null;
  body: string;
  contentType: string;
  finalUrl: string;
  error: string;
  failureKind?: RunRecord["failureKind"];
}

async function fetchText(deps: AppDeps, url: string, kaggle: AppDeps["kaggle"], cacheKey?: string): Promise<Fetched> {
  const headers: Record<string, string> = { "user-agent": AGENT, accept: "text/html,application/json,application/xml,text/markdown,text/plain;q=0.9,*/*;q=0.5" };
  if (kaggle) headers.authorization = `Basic ${Buffer.from(`${kaggle.username}:${kaggle.key}`).toString("base64")}`;
  const cached = cacheKey ? getCachedPage(deps, cacheKey) : undefined;
  if (cached?.etag) headers["if-none-match"] = cached.etag;
  if (cached?.lastModified) headers["if-modified-since"] = cached.lastModified;
  try {
    const response = await deps.fetchImpl(url, { redirect: "follow", signal: AbortSignal.timeout(30_000), headers });
    const contentType = response.headers.get("content-type") ?? "";
    const finalUrl = response.url || url;
    if (response.status === 304) {
      if (!cached) return { ok: false, status: 304, body: "", contentType, finalUrl, error: "HTTP 304：本地没有可恢复的缓存响应", failureKind: "access" };
      const restored: CachedPage = {
        ...cached,
        etag: response.headers.get("etag") ?? cached.etag,
        lastModified: response.headers.get("last-modified") ?? cached.lastModified,
      };
      if (cacheKey) setCachedPage(deps, cacheKey, restored);
      return { ok: true, status: 304, body: restored.body, contentType: restored.contentType, finalUrl: restored.finalUrl, error: "" };
    }
    if (!response.ok) return { ok: false, status: response.status, body: "", contentType, finalUrl, error: httpReason(response.status) };
    const configuredMaxBytes = deps.maxResponseBytes ?? DEFAULT_MAX_RESPONSE_BYTES;
    const maxBytes = Number.isFinite(configuredMaxBytes) ? Math.max(1, Math.min(MAX_RESPONSE_BYTES, Math.floor(configuredMaxBytes))) : DEFAULT_MAX_RESPONSE_BYTES;
    const declaredLength = Number(response.headers.get("content-length"));
    if (Number.isFinite(declaredLength) && declaredLength > maxBytes) {
      await response.body?.cancel().catch(() => undefined);
      return { ok: false, status: response.status, body: "", contentType, finalUrl, error: `响应超过 ${maxBytes} 字节上限`, failureKind: "parse" };
    }
    const read = await readBody(response, maxBytes);
    if (read.tooLarge) return { ok: false, status: response.status, body: "", contentType, finalUrl, error: `响应超过 ${maxBytes} 字节上限`, failureKind: "parse" };
    if (cacheKey && sameHost(url, finalUrl)) {
      setCachedPage(deps, cacheKey, {
        body: read.body,
        contentType,
        finalUrl,
        etag: response.headers.get("etag") ?? "",
        lastModified: response.headers.get("last-modified") ?? "",
      });
    }
    return { ok: true, status: response.status, body: read.body, contentType, finalUrl, error: "" };
  } catch (error) {
    const raw = error instanceof Error ? error.message : String(error);
    return { ok: false, status: null, body: "", contentType: "", finalUrl: url, error: /timeout|aborted/i.test(raw) ? "超过 30 秒没有响应" : "没有连上" };
  }
}

interface BodyRead {
  body: string;
  tooLarge: boolean;
}

async function readBody(response: Response, maxBytes: number): Promise<BodyRead> {
  if (!response.body) {
    const body = await response.text();
    return Buffer.byteLength(body, "utf8") > maxBytes ? { body: "", tooLarge: true } : { body, tooLarge: false };
  }
  const reader = response.body.getReader();
  const decoder = new TextDecoder();
  const parts: string[] = [];
  let bytes = 0;
  try {
    while (true) {
      const chunk = await reader.read();
      if (chunk.done) break;
      bytes += chunk.value.byteLength;
      if (bytes > maxBytes) {
        await reader.cancel().catch(() => undefined);
        return { body: "", tooLarge: true };
      }
      parts.push(decoder.decode(chunk.value, { stream: true }));
    }
    parts.push(decoder.decode());
    return { body: parts.join(""), tooLarge: false };
  } finally {
    reader.releaseLock();
  }
}

function credentialIdentity(credentials: AppDeps["kaggle"]): string {
  if (!credentials) return "anonymous";
  return createHash("sha256").update(`${credentials.username}\0${credentials.key}`).digest("hex");
}

function sameHost(left: string, right: string): boolean {
  try {
    return new URL(left).host === new URL(right).host;
  } catch {
    return false;
  }
}

function keptLine(store: LedgerStore, source: SourceDef, why: string): string {
  return store.count(source) > 0 ? `${why}。上次成功的行还留着` : `${why}。库里也没有上一轮的行`;
}

const COLUMN_NAME: Record<ColumnKind, string> = { hot: "热榜", price: "价目", rank: "排名", event: "厂商动态" };

/** 推送开关打开的栏目，把这一轮的变化写进 dataDir/digests。 */
async function writeDigests(deps: AppDeps, store: LedgerStore, sources: readonly SourceDef[], diffCursor: number): Promise<void> {
  const day = shanghaiDate(deps.now());
  const columns = [...new Set(sources.map((source) => source.column))];
  const folder = path.join(deps.dataDir, "digests");
  const changes = store.diffsAfter(diffCursor);
  for (const column of columns) {
    if (!store.setting(`push_${column}`, column === "hot")) continue;
    const diffs = changes.filter((diff) => diff.column === column);
    const lines = diffs.length === 0
      ? [`# ${COLUMN_NAME[column]} ${day}`, "这一栏本轮没有相对上一轮的变化。"]
      : [`# ${COLUMN_NAME[column]} ${day}`, ...diffs.map((diff) => `- ${diff.label}：${diff.field} ${shownDiff(diff.field, diff.oldValue) || "空"} → ${shownDiff(diff.field, diff.newValue)}`)];
    await mkdir(folder, { recursive: true });
    await appendFile(path.join(folder, `${day}.md`), `${lines.join("\n")}\n\n`, "utf8");
  }
}

function shownDiff(field: string, value: string): string {
  return field === "价格" ? displayMoneyText(value) : value;
}

function httpReason(status: number): string {
  if (status === 401 || status === 403) return `HTTP ${status}：网站拒绝访问（要登录或地区受限），不绕过`;
  if (status === 404) return "HTTP 404：地址不存在了";
  if (status === 429) return "HTTP 429：请求太频繁，下轮再试";
  return `HTTP ${status}`;
}

async function saveRaw(dataDir: string, id: string, hash: string, contentType: string, body: string): Promise<string> {
  const ext = /json/i.test(contentType) ? "json" : /xml|rss/i.test(contentType) ? "xml" : /markdown/i.test(contentType) ? "md" : /html/i.test(contentType) ? "html" : "txt";
  // 日期跟随 runs 中的观测记录。同一来源重复取得相同正文只保存一份文件。
  const folder = path.join(dataDir, "raw", "versions", hash.slice(0, 2));
  await mkdir(folder, { recursive: true });
  // 进程中断可能留下半份文件。复用前核对正文，保留异常文件，在独立路径写入完整版本。
  for (const suffix of ["", "-recovered"]) {
    const file = path.join(folder, `${id}-${hash}${suffix}.${ext}`);
    try {
      await writeFile(file, body, { encoding: "utf8", flag: "wx" });
      return file;
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== "EEXIST") throw error;
      if (await readFile(file, "utf8") === body) return file;
    }
  }
  throw new Error("存档文件与正文不符，已保留原文件，请检查存储空间。");
}
