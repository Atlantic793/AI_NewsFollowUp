import { groundBrief, ruleBrief, type BriefHit, type BriefMode } from "@followup/core";
import type { AppDeps } from "../types.js";
import { readLlmConfig } from "./llm-config.js";

export interface Brief {
  mode: BriefMode;
  text: string;
  note?: string;
}

/** 有密钥就让模型抽取、清洗并概括；数字必须能在原文里找到。否则用规则概括。 */
export async function llmBrief(deps: AppDeps, query: string, hits: readonly BriefHit[]): Promise<Brief> {
  const rule = ruleBrief(query, hits);
  const { apiKey: key, baseUrl: base, model } = readLlmConfig();
  if (!key || hits.length === 0) return { mode: "rule", text: rule, note: !key ? "未配置模型密钥，使用规则概括。" : "没有匹配原文，未调用模型。" };
  const corpus = hits.map((hit) => hit.excerpt).join("\n");
  const packed = hits.map((hit) => `【${hit.sourceId} ${hit.title}】\n${hit.excerpt.slice(0, 1200)}`).join("\n\n");
  try {
    const response = await deps.fetchImpl(`${base}/chat/completions`, {
      method: "POST",
      redirect: "follow",
      signal: AbortSignal.timeout(30_000),
      headers: { authorization: `Bearer ${key}`, "content-type": "application/json" },
      body: JSON.stringify({
        model,
        temperature: 0,
        messages: [
          {
            role: "system",
            content: "你是数据采集作业的摘录员。只根据给定原文做三件事：抽取和问题相关的字段，去掉导航和套话，用中文概括。价格、分数、百分比必须在原文里逐字出现。原文没有的数字不要写。不要补充常识。",
          },
          { role: "user", content: `问题：${query}\n\n原文：\n${packed}` },
        ],
      }),
    });
    if (!response.ok) return { mode: "rule", text: rule, note: `模型服务返回 HTTP ${response.status}，已使用规则概括。` };
    const data = await response.json() as { choices?: Array<{ message?: { content?: string } }> };
    const grounded = groundBrief(data.choices?.[0]?.message?.content ?? "", corpus);
    return grounded ? { mode: "llm", text: grounded } : { mode: "rule", text: rule, note: "模型结果未通过原文核对，已使用规则概括。" };
  } catch {
    return { mode: "rule", text: rule, note: "模型请求超时、连接失败或返回格式不可用，已使用规则概括。" };
  }
}
