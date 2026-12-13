import { describe, expect, it, vi } from "vitest";
import { readTemporalResponse } from "../src/temporal-api.js";

function response(...messages: unknown[]) {
  const bytes = new TextEncoder().encode(messages.map((v) => JSON.stringify(v)).join("\n"));
  const body = new ReadableStream<Uint8Array>({
    start(controller) {
      for (let i = 0; i < bytes.length; i += 2) controller.enqueue(bytes.slice(i, i + 2));
      controller.close();
    },
  });
  return new Response(body, { headers: { "content-type": "application/x-ndjson; charset=utf-8" } });
}

describe("分段问答读取", () => {
  it("中文被拆成多段、末尾没有换行时依然按序展示", async () => {
    const order: string[] = [];
    const result = await readTemporalResponse(response({ type: "plan", plan: { query: "价格" } },
      { type: "evidence", preview: { warnings: ["观测间隔"] } }, { type: "answer", answer: { status: "partial" } }),
    (plan) => order.push(plan.query), (preview) => order.push(preview.warnings[0]));
    expect(order).toEqual(["价格", "观测间隔"]);
    expect(result.status).toBe("partial");
  });

  it("缺少最终回答时只保留已收到的预览", async () => {
    const preview = vi.fn();
    await expect(readTemporalResponse(response({ type: "evidence", preview: { evidence: [] } }), vi.fn(), preview)).rejects.toThrow("中断");
    expect(preview).toHaveBeenCalledTimes(1);
    await expect(readTemporalResponse(response({ type: "error", message: "生成失败" }), vi.fn(), preview)).rejects.toThrow("生成失败");
  });

  it("兼容 JSON 澄清和并发上限错误", async () => {
    const clarify = { status: "needs_clarification", candidates: [] };
    expect(await readTemporalResponse(Response.json(clarify), vi.fn(), vi.fn())).toEqual(clarify);
    await expect(readTemporalResponse(Response.json({ error: { message: "请稍后再试" } }, { status: 429 }), vi.fn(), vi.fn())).rejects.toMatchObject({ status: 429, message: "请稍后再试" });
  });
});
