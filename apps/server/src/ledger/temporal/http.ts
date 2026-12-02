import type { Hono } from "hono";
import { existsSync } from "node:fs";
import path from "node:path";
import type { AppDeps } from "../../types.js";
import { bad } from "../../http-error.js";
import { jsonBody } from "../params.js";
import { temporalEntities } from "../models.js";
import { readLlmConfig } from "../llm-config.js";
import type { LedgerStore } from "../store.js";
import { planQuestion } from "./planner.js";
import { retrieveEvidence } from "./retrieve.js";
import { generateAnswer } from "./answer.js";

export function mountTemporal(app: Hono, store: LedgerStore, deps: AppDeps): void {
  let active = 0;
  app.get("/api/ledger/temporal/status", (c) => c.json({ index: store.temporal.status(), generationConfigured: Boolean(readLlmConfig().apiKey), models: temporalEntities(store), demoData: existsSync(path.join(deps.dataDir, "虚构演示数据.txt")) }));
  app.post("/api/ledger/temporal/plan", async (c) => c.json(planQuestion(await jsonBody(c.req), temporalEntities(store), deps.now())));
  app.post("/api/ledger/temporal/ask", async (c) => {
    const plan = planQuestion(await jsonBody(c.req), temporalEntities(store), deps.now());
    if ("status" in plan) return c.json(plan);
    // 读取请求体可能让出执行权，必须在最后一个 await 之后检查并立即占用名额。
    if (active >= 2) throw bad(429, "ASK_BUSY", "已有问答正在生成，请稍后再试。");
    active++;
    try {
      const evidence = retrieveEvidence(store.temporal, plan);
      return c.json(await generateAnswer(deps, store.temporal, plan, evidence, c.req.raw.signal));
    } finally { active--; }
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
    return c.json(answer);
  });
}
