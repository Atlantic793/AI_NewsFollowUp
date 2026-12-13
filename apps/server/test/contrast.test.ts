import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import type { ContrastDataset, TemporalEvidence, TemporalPlan } from "@followup/core";
import { quoteExample } from "@followup/core/quote-example";
import { KeywordIndex } from "../../../eval/temporal/keyword.js";

describe("普通检索与时序检索对照实验", () => {
  it("按照相同的词频排序，B 组先限定厂商和实体再截取，不偷用时间标签", () => {
    const row = (id: string, product: string, vendor: string, title: string): TemporalEvidence => ({
      id, product, vendor, title, documentId: id, versionId: id, kind: "price", sourceId: "P01", excerpt: title, url: "",
      observedAt: "2026-11-30T01:00:00Z", publishedAt: "", availableAt: "", validFrom: "", factKey: id, origin: "collected", price: null,
    });
    const plan: TemporalPlan = {
      query: "价格", entity: { name: "model-a", aliases: ["别名"], vendor: "甲", id: "a" },
      from: "2026-11-01", to: "2026-11-10", stateAt: "2026-11-10", timeBasis: "observed",
      intent: "state", timezone: "Asia/Shanghai", topics: [], metric: "all", plannedAt: "",
    };
    const idx = new KeywordIndex([row("1", "model-a", "乙", "价格 价格 价格"), row("2", "model-a-pro", "甲", "价格 价格"), row("3", "别名", "甲", "价格")]);
    expect(idx.search(plan, false, 1).map((e) => e.id)).toEqual(["1"]);
    expect(idx.search(plan, true, 1).map((e) => e.id)).toEqual(["3"]);
    expect(idx.search({ ...plan, query: "无关词" }, false, 8)).toEqual([]);
  });

  it("核对网页所用题集、语料指纹、同日版本去重、计分分母和逐题结果", () => {
    const bytes = (name: string) => readFileSync("eval/temporal/" + name);
    const hash = (name: string) => createHash("sha256").update(bytes(name)).digest("hex");
    const data: ContrastDataset = JSON.parse(bytes("contrast-results.json").toString());
    const questions = JSON.parse(bytes("contrast-questions.json").toString());
    expect(data.corpusSha256).toBe(hash("corpus.json"));
    expect(data.questionsSha256).toBe(hash("contrast-questions.json"));
    expect(data.supplementSha256).toBe(quoteExample().pairs[0].after?.archiveHash);
    expect(data.budget).toBe(questions.budget);
    expect(data.cases.map((c) => [c.id, c.query, c.targets.length])).toEqual(questions.questions.map(
      (q: { id: string; query: string; targets: unknown[] }) => [q.id, q.query, q.targets.length]));
    for (const method of ["keyword", "entity", "temporal"] as const) {
      let required = 0, covered = 0, complete = 0, negative = 0, unsafe = 0, hits = 0, outside = 0;
      for (const q of data.cases) {
        const list = q.methods[method].hits;
        expect(list.length).toBeLessThanOrEqual(data.budget);
        expect(new Set(list.map((e) => e.observed + e.version)).size).toBe(list.length);
        const found = new Set(list.flatMap((e) => e.matches));
        for (const index of found) expect(q.targets[index]).toBeTruthy();
        expect(q.methods[method].covered).toBe(found.size);
        hits += list.length;
        outside += list.filter((e) => e.outside).length;
        required += q.targets.length;
        covered += found.size;
        if (!q.targets.length) { negative++; if (list.length) unsafe++; }
        else if (found.size === q.targets.length) complete++;
      }
      expect(data.totals[method]).toMatchObject({ required, covered, complete, answerable: data.cases.length - negative, negative, unsafe, hits, outside });
    }
  });
});
