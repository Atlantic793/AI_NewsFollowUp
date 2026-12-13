import type { Hono } from "hono";
import type { TemporalAnswer, TemporalClarification, TemporalStreamEvent } from "@followup/core";
import { readFile } from "node:fs/promises";
import { existsSync } from "node:fs";
import path from "node:path";
import type { AppDeps } from "../../types.js";
import { bad } from "../../http-error.js";
import { dateRange, jsonBody, pagination } from "../params.js";
import { temporalEntities } from "../models.js";
import { readLlmConfig } from "../llm-config.js";
import type { LedgerStore } from "../store.js";
import { planQuestion } from "./planner.js";
import { retrieveEvidence } from "./retrieve.js";
import { generateAnswer } from "./answer.js";

export function mountTemporal(app: Hono, store: LedgerStore, deps: AppDeps): void {
  let active = 0;
  app.use("/api/ledger/temporal/*", async (c, next) => {
    c.header("Cache-Control", "no-store");
    await next();
  });
  app.get("/api/ledger/temporal/status", (c) => c.json({ index: store.temporal.status(), generationConfigured: Boolean(readLlmConfig().apiKey), models: temporalEntities(store), demoData: existsSync(path.join(deps.dataDir, "虚构演示数据.txt")) }));
  app.post("/api/ledger/temporal/plan", async (c) => c.json(planQuestion(await jsonBody(c.req), temporalEntities(store), deps.now())));
  app.post("/api/ledger/temporal/ask", async (c) => {
    const plan = planQuestion(await jsonBody(c.req), temporalEntities(store), deps.now());
    if ("status" in plan) return c.json(plan);
    // 读取请求体可能让出执行权，必须在最后一个 await 之后检查并立即占用名额。
    if (active >= 2) throw bad(429, "ASK_BUSY", "已有问答正在生成，请稍后再试。");
    active++;
    const signal = c.req.raw.signal;
    // 同一请求只检索一次。保留原 JSON 协议，流式界面即使模型超时也能查看已经取得的证据。
    if (c.req.header("accept")?.includes("application/x-ndjson")) {
      const controller = new AbortController();
      const combined = AbortSignal.any([signal, controller.signal]);
      const body = new ReadableStream<Uint8Array>({
        async start(stream) {
          const encoder = new TextEncoder();
          const emit = (event: TemporalStreamEvent) => {
            if (!combined.aborted) stream.enqueue(encoder.encode(JSON.stringify(event) + "\n"));
          };
          try {
            emit({ type: "plan", plan });
            const evidence = retrieveEvidence(store.temporal, plan);
            emit({ type: "evidence", preview: { plan, ...evidence } });
            const answer = await generateAnswer(deps, store.temporal, plan, evidence, combined);
            emit({ type: "answer", answer });
          } catch {
            emit({ type: "error", message: "本次问答未完成，已返回的证据仍可核对。" });
          } finally {
            active--;
            if (!controller.signal.aborted) stream.close();
          }
        },
        cancel: () => controller.abort(),
      });
      return c.body(body, 200, { "Content-Type": "application/x-ndjson; charset=utf-8", "X-Accel-Buffering": "no" });
    }
    try {
      const evidence = retrieveEvidence(store.temporal, plan);
      return c.json(await generateAnswer(deps, store.temporal, plan, evidence, signal));
    } finally { active--; }
  });

  app.get("/api/ledger/temporal/answers", (c) => {
    const query = c.req.query();
    const q = query.q?.trim() ?? "";
    if (q.length > 200 || (query.favorite !== undefined && !["0", "1"].includes(query.favorite))) throw bad(400, "QUERY_INVALID", "搜索条件无效。");
    return c.json(store.temporal.answers({ q, favorite: query.favorite === "1", ...dateRange(query.from, query.to), ...pagination(query, 100) }));
  });
  app.post("/api/ledger/temporal/answers/:id/favorite", async (c) => {
    const { favorite } = await jsonBody(c.req);
    const id = c.req.param("id");
    if (!/^[a-f0-9-]{36}$/.test(id) || typeof favorite !== "boolean") throw bad(400, "ANSWER_INVALID", "回答编号或收藏状态无效。");
    if (!store.temporal.favorite(id, favorite)) throw bad(404, "ANSWER_NOT_FOUND", "没有这份保存的回答。");
    return c.json({ id, favorite });
  });

  app.get("/api/ledger/temporal/contrast", async (c) => {
    const file = new URL("../../../../../eval/temporal/contrast-results.json", import.meta.url);
    const data = await readFile(file, "utf8").catch(() => { throw bad(404, "EXPERIMENT_MISSING", "没有找到离线对照结果，请先运行检索实验。"); });
    return c.json(JSON.parse(data));
  });

  // 演示只读取公开评测结果。绝不提供 trace、文件路径、用户问答或模型请求体。
  app.get("/api/ledger/temporal/demo/:id", async (c) => {
    const id = c.req.param("id");
    if (!["Q01", "Q29", "Q30", "Q35"].includes(id)) throw bad(404, "DEMO_NOT_FOUND", "没有这份演示案例。");
    const file = new URL("../../../../../eval/temporal/results/delivery-results/" + id + ".json", import.meta.url);
    const data = await readFile(file, "utf8").catch(() => { throw bad(404, "DEMO_NOT_FOUND", "演示文件缺失，请检查项目的评测结果目录。"); });
    const item = JSON.parse(data) as { request: { query: string; from: string; to: string; modelId?: string; timeBasis: string }; answer?: TemporalAnswer; plan: TemporalClarification };
    const { query, from, to, timeBasis, modelId } = item.request;
    return c.json({ id, query, request: { query, from, to, timeBasis, modelId }, result: item.answer ?? item.plan });
  });
  app.get("/api/ledger/temporal/evidence/:id", (c) => {
    const id = c.req.param("id");
    if (!/^[a-f0-9]{64}$/.test(id)) throw bad(400, "EVIDENCE_ID_INVALID", "证据编号无效。");
    const evidence = store.temporal.evidence(id);
    if (!evidence) throw bad(404, "EVIDENCE_NOT_FOUND", "没有这份历史证据。");
    return c.json(evidence);
  });
  app.get("/api/ledger/temporal/answers/:id", (c) => {
    const id = c.req.param("id");
    if (!/^[a-f0-9-]{36}$/.test(id)) throw bad(400, "ANSWER_ID_INVALID", "回答编号无效。");
    const answer = store.temporal.answer(id);
    if (!answer) throw bad(404, "ANSWER_NOT_FOUND", "没有这份保存的回答。");
    return c.json(c.req.query("view") === "record" ? { result: answer, favorite: store.temporal.isFavorite(id) } : answer);
  });
}
