import { describe, expect, it } from "vitest";
import { groupEventCards, type CardEvent } from "../src/event-cards.js";

const event = (overrides: Partial<CardEvent> = {}): CardEvent => ({
  id: 1,
  sourceId: "feed-a",
  vendor: "OpenAI",
  type: "release",
  title: "OpenAI releases GPT-5",
  date: "2026-11-30",
  detail: "Release details",
  url: "https://openai.example/news/gpt-5",
  excerpt: "Original excerpt",
  brief: "Original brief",
  fetchedAt: "2026-11-30T10:00:00.000Z",
  ...overrides,
});

describe("groupEventCards", () => {
  it("合并跨来源的同一发布，并保留两条原始来源", () => {
    const news = event({
      id: 10,
      sourceId: "news",
      type: "news",
      title: "GPT-5 is now available for coding agents",
      url: "https://openai.example/articles/gpt-5-coding",
    });
    const changelog = event({
      id: 20,
      sourceId: "updates",
      type: "release",
      title: "OpenAI announces GPT-5 for coding agents",
      url: "https://openai.example/changelog#2026-11-30-gpt-5",
    });

    const cards = groupEventCards([news, changelog]);

    expect(cards).toHaveLength(1);
    expect(cards[0]?.types).toEqual(["release", "news"]);
    expect(cards[0]?.sources).toEqual([news, changelog]);
    expect(cards[0]?.sources[0]).toBe(news);
    expect(cards[0]?.sources[1]).toBe(changelog);
    expect(cards[0]?.reason).toContain("型号或版本");
  });

  it("不合并不同版本、不同动作、不同日期或不同厂商的记录", () => {
    const differentVersions = groupEventCards([
      event({ sourceId: "gpt-5", title: "OpenAI launches GPT-5 model" }),
      event({ sourceId: "gpt-5-1", title: "OpenAI launches GPT-5.1 model" }),
    ]);
    const differentVariants = groupEventCards([
      event({ sourceId: "gpt-5-4", title: "Introducing GPT-5.4" }),
      event({ sourceId: "gpt-5-4-mini", title: "Introducing GPT-5.4 mini" }),
    ]);
    const differentActions = groupEventCards([
      event({ sourceId: "release", title: "OpenAI launches GPT-5 API" }),
      event({ sourceId: "pricing", title: "OpenAI cuts prices for GPT-5 API" }),
    ]);
    const separateUpdates = groupEventCards([
      event({
        sourceId: "same-feed",
        title: "GPT-5 update adds visual generation",
        url: "https://openai.example/changelog/gpt-5",
      }),
      event({
        sourceId: "same-feed",
        title: "GPT-5 update adds a larger context window",
        url: "https://openai.example/changelog/gpt-5",
      }),
    ]);
    const differentDates = groupEventCards([
      event({ sourceId: "today", title: "OpenAI launches GPT-6", date: "2026-11-30" }),
      event({ sourceId: "yesterday", title: "OpenAI launches GPT-6", date: "2026-11-29" }),
    ]);
    const differentVendors = groupEventCards([
      event({ sourceId: "openai", title: "OpenAI launches GPT-6" }),
      event({ sourceId: "other", vendor: "Other AI", title: "OpenAI launches GPT-6" }),
    ]);
    const announcementAndStatus = groupEventCards([
      event({ sourceId: "announcement", type: "news", title: "OpenAI API is operational" }),
      event({ sourceId: "status", type: "status", title: "OpenAI API is operational" }),
      event({ sourceId: "incident", type: "incident", title: "OpenAI API is operational" }),
    ]);

    expect(differentVersions).toHaveLength(2);
    expect(differentVariants).toHaveLength(2);
    expect(differentActions).toHaveLength(2);
    expect(separateUpdates).toHaveLength(2);
    expect(differentDates).toHaveLength(2);
    expect(differentVendors).toHaveLength(2);
    expect(announcementAndStatus).toHaveLength(3);
  });

  it("不因共享的 changelog 或概览文档 URL 合并同日不同事项", () => {
    const cards = groupEventCards([
      event({
        sourceId: "feed-one",
        title: "A new developer dashboard opens today",
        url: "https://vendor.example/changelog.md",
      }),
      event({
        sourceId: "feed-two",
        title: "The research team publishes its annual safety results",
        url: "https://vendor.example/changelog.md",
      }),
      event({
        sourceId: "feed-three",
        title: "A new safety model arrives",
        url: "https://vendor.example/release-notes/overview.md",
      }),
      event({
        sourceId: "feed-four",
        title: "The company adds a developer console",
        url: "https://vendor.example/release-notes/overview.md",
      }),
      event({
        sourceId: "same-feed",
        title: "A distinct second item from one feed",
        url: "https://vendor.example/articles/shared-page",
      }),
      event({
        sourceId: "same-feed",
        title: "A different announcement from the same feed",
        url: "https://vendor.example/articles/shared-page",
      }),
    ]);

    expect(cards).toHaveLength(6);
  });

  it("忽略跟踪参数后可按同一具体事件链接归并", () => {
    const first = event({
      sourceId: "news",
      title: "A new model arrives for developers",
      url: "https://vendor.example/articles/model-launch?utm_source=newsletter",
    });
    const second = event({
      sourceId: "updates",
      type: "news",
      title: "The company introduces a faster coding assistant",
      url: "https://vendor.example/articles/model-launch?utm_source=changelog",
    });

    const cards = groupEventCards([first, second]);

    expect(cards).toHaveLength(1);
    expect(cards[0]?.sources).toHaveLength(2);
    expect(cards[0]?.reason).toContain("具体事件链接");
  });

  it("保留同一 changelog 页面上不同锚点的区分", () => {
    const cards = groupEventCards([
      event({
        sourceId: "release",
        title: "GPT-5 release",
        url: "https://vendor.example/changelog#model-release",
      }),
      event({
        sourceId: "news",
        type: "news",
        title: "GPT-5 release",
        url: "https://vendor.example/changelog#api-pricing",
      }),
    ]);

    expect(cards).toHaveLength(2);
  });

  it("输入顺序和数据库行 id、采集时间变化不影响分组及稳定 id", () => {
    const rows = [
      event({
        id: 31,
        sourceId: "release-feed",
        title: "OpenAI announces GPT-5 for coding agents",
        url: "https://openai.example/changelog#gpt-5",
      }),
      event({
        id: 87,
        sourceId: "news-feed",
        type: "news",
        title: "GPT-5 is now available for coding agents",
        url: "https://openai.example/news/gpt-5-coding",
      }),
    ];
    const forward = groupEventCards(rows);
    const changedCapture = rows.map((row) => ({
      ...row,
      id: row.id + 1000,
      fetchedAt: "2026-12-01T00:00:00.000Z",
    }));
    const reversed = groupEventCards([...changedCapture].reverse());

    expect(reversed.map((card) => card.id)).toEqual(forward.map((card) => card.id));
    expect(reversed.map((card) => card.sources.map((source) => source.sourceId)))
      .toEqual(forward.map((card) => card.sources.map((source) => source.sourceId)));
  });

  it.each([
    ["GPT-4o launched", "GPT-4o mini launched"],
    ["Introducing GPT-4.1", "Introducing GPT-4.1 nano"],
    ["Gemini 3 Flash released", "Gemini 3 Flash-Lite released"],
    ["Qwen3-8B released", "Qwen3-32B released"],
    ["DeepSeek-R1 released", "DeepSeek-R1-0528 released"],
    ["Introducing Kimi-K2", "Introducing Kimi-K2-Thinking"],
    ["GLM-4.5 released", "GLM-4.5-Air released"],
    ["Llama 3.1 405B released", "Llama 3.1 70B released"],
  ])("型号后缀不同不因相似标题合并：%s / %s", (firstTitle, secondTitle) => {
    const cards = groupEventCards([
      event({ sourceId: "first", title: firstTitle, url: "https://vendor.example/news/first" }),
      event({ sourceId: "second", title: secondTitle, url: "https://vendor.example/news/second" }),
    ]);
    expect(cards).toHaveLength(2);
  });
});
