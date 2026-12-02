import { mkdtempSync, rmSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { Hono } from "hono";
import { afterEach, describe, expect, it, vi } from "vitest";
import { mountLedger } from "../src/ledger/http.js";
import { HttpError } from "../src/http-error.js";
import type { LedgerStore } from "../src/ledger/store.js";

const resources: Array<{ store: LedgerStore; dir: string }> = [];
function setup(fetchImpl: typeof fetch = (async () => new Response("", { status: 404 })) as typeof fetch) {
  const dir = mkdtempSync(path.join(os.tmpdir(), "hc-request-safety-"));
  const app = new Hono();
  app.onError((e, c) => c.json({ error: { message: e.message } }, e instanceof HttpError ? e.status : 500));
  const store = mountLedger(app, { dataDir: dir, now: () => new Date("2026-12-01T04:00:00Z"), gapMs: 0, kaggle: null, fetchImpl });
  resources.push({ store, dir });
  return { app, store };
}
afterEach(() => { for (const { store, dir } of resources.splice(0)) { store.close(); rmSync(dir, { recursive: true, force: true }); } });
const payload = JSON.stringify({ enabled: false });

describe("本机 API 的写入边界和采集互斥", () => {
  it("同时开始只能有一轮获得执行权，并能通过轻量接口等待完成", async () => {
    let release!: () => void;
    const gate = new Promise<void>((resolve) => { release = resolve; });
    let calls = 0;
    const { app } = setup((async () => { calls++; await gate; return new Response("", { status: 404 }); }) as typeof fetch);
    const start = () => app.request("/api/ledger/run", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ ids: ["P02"] }) });
    try {
      const responses = await Promise.all([start(), start()]);
      expect(responses.map((response) => response.status).sort()).toEqual([200, 409]);
      expect(calls).toBe(1);
    } finally { release(); }
    await vi.waitFor(async () => expect((await (await app.request("/api/ledger/run/status")).json()).run.state).toBe("idle"));
  });

  it.each([
    { origin: "https://untrusted.example", "content-type": "text/plain" },
    { origin: "https://untrusted.example", "content-type": "application/json" },
    { origin: "null", "content-type": "application/json" },
    { "sec-fetch-site": "cross-site", "content-type": "application/json" },
  ])("拒绝跨源写入且开关不变：%j", async (headers) => {
    const { app, store } = setup();
    const result = await app.request("/api/ledger/sources/P02", { method: "POST", headers, body: payload });
    expect(result.status).toBe(403);
    expect(store.sources().find((source) => source.id === "P02")?.enabled).toBe(true);
  });

  it("拒绝伪装成文本的 JSON、非本机 Host 和跨源删除", async () => {
    const { app, store } = setup();
    expect((await app.request("/api/ledger/sources/P02", { method: "POST", headers: { "content-type": "text/plain" }, body: payload })).status).toBe(415);
    expect((await app.request("http://rebinding.example/api/ledger/sources/P02", { method: "POST", headers: { "content-type": "application/json", origin: "http://rebinding.example" }, body: payload })).status).toBe(403);
    store.addWatch("model-x", "2026-12-01");
    expect((await app.request("/api/ledger/watch/model-x", { method: "DELETE", headers: { origin: "https://untrusted.example" } })).status).toBe(403);
    expect(store.watches()).toEqual(["model-x"]);
  });

  it("保留同源浏览器、开发代理和无 Origin JSON 客户端", async () => {
    const { app, store } = setup();
    for (const origin of ["http://localhost", "http://127.0.0.1:5173", ""]) {
      store.setEnabled("P02", true);
      const url = (origin || "http://localhost") + "/api/ledger/sources/P02";
      const headers: Record<string, string> = { "content-type": "application/json; charset=utf-8" };
      if (origin) headers.origin = origin;
      expect((await app.request(url, { method: "POST", headers, body: payload })).status).toBe(200);
      expect(store.sources().find((source) => source.id === "P02")?.enabled).toBe(false);
    }
    expect((await app.request("/api/ledger/watch/model-x", { method: "DELETE" })).status).toBe(200);
  });
});
