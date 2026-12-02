export const DEFAULT_LLM_BASE_URL = "https://api.deepseek.com";
export const DEFAULT_LLM_MODEL = "deepseek-chat";

export interface LlmConfig {
  baseUrl: string;
  model: string;
  apiKey: string;
}

/** 采集提示与搜索概括共用项目文档规定的兼容接口默认值。 */
export function readLlmConfig(env: NodeJS.ProcessEnv = process.env): LlmConfig {
  return {
    baseUrl: (env.OPENAI_BASE_URL?.trim() || DEFAULT_LLM_BASE_URL).replace(/\/$/, ""),
    model: env.OPENAI_MODEL?.trim() || DEFAULT_LLM_MODEL,
    apiKey: env.OPENAI_API_KEY ?? "",
  };
}
