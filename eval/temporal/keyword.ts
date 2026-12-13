import type { TemporalEvidence, TemporalPlan } from "@followup/core";
import { eventMentions } from "../../apps/server/src/ledger/event-store.js";
import { normalizeModel } from "../../apps/server/src/ledger/temporal/store.js";
import { dayOf } from "../../apps/server/src/ledger/temporal/time.js";

function tokens(text: string) {
  const terms: string[] = [];
  for (const match of text.normalize("NFKC").toLowerCase().matchAll(/[a-z0-9]+(?:[-_.][a-z0-9]+)*|\p{Script=Han}+/gu)) {
    const term = match[0];
    if (/^\p{Script=Han}/u.test(term)) {
      if (term.length === 1) terms.push(term);
      for (let i = 1; i < term.length; i++) terms.push(term.slice(i - 1, i + 1));
    } else terms.push(term);
  }
  return terms;
}

export function sameEntity(item: TemporalEvidence, plan: TemporalPlan) {
  if (item.vendor !== plan.entity.vendor) return false;
  const names = [plan.entity.name, ...plan.entity.aliases];
  if (item.kind === "price") return names.some((name) => normalizeModel(name) === normalizeModel(item.product));
  const text = (item.title + "\n" + item.excerpt).replace(/\]\([^)]*\)/gu, "]").replace(/https?:\/\/\S+/gu, "");
  return names.some((name) => eventMentions(name, text) || eventMentions(name.replaceAll("-", " "), text));
}

/** 普通检索和实体检索共享同一 BM25 索引。可检索日期文本，但没有时间过滤或版本选择。 */
export class KeywordIndex {
  private lengths: number[] = [];
  private postings = new Map<string, Array<[number, number]>>();
  private mean: number;

  constructor(private readonly docs: TemporalEvidence[]) {
    docs.forEach((doc, index) => {
      const words = tokens([doc.vendor, doc.product, doc.title, doc.excerpt, doc.price?.tier, doc.price?.condition,
        doc.price?.metric, doc.publishedAt, dayOf(doc.observedAt), doc.validFrom, doc.validUntil].join(" "));
      this.lengths.push(words.length);
      const tf = new Map<string, number>();
      for (const word of words) tf.set(word, (tf.get(word) ?? 0) + 1);
      for (const [word, count] of tf) {
        const posting = this.postings.get(word) ?? [];
        posting.push([index, count]);
        this.postings.set(word, posting);
      }
    });
    this.mean = this.lengths.reduce((a, b) => a + b, 0) / docs.length;
  }

  search(plan: TemporalPlan, filterEntity: boolean, budget: number): TemporalEvidence[] {
    const scores = new Map<number, number>();
    for (const term of new Set(tokens(plan.query))) {
      const matches = this.postings.get(term);
      if (!matches) continue;
      const idf = Math.log(1 + (this.docs.length - matches.length + .5) / (matches.length + .5));
      for (const [index, count] of matches) {
        const weight = count * 2.2 / (count + 1.2 * (.25 + .75 * this.lengths[index] / this.mean));
        scores.set(index, (scores.get(index) ?? 0) + idf * weight);
      }
    }
    const ranked = [...scores].sort((a, b) => b[1] - a[1] || this.docs[a[0]].id.localeCompare(this.docs[b[0]].id));
    const hits: TemporalEvidence[] = [];
    for (const [index] of ranked) {
      const item = this.docs[index];
      if (!filterEntity || sameEntity(item, plan)) hits.push(item);
      if (hits.length >= budget) break;
    }
    return hits;
  }
}
