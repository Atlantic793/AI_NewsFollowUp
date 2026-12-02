import { mkdirSync, writeFileSync } from "node:fs";
import path from "node:path";
import { temporalEntities } from "../../apps/server/src/ledger/models.js";
import { eventMentions } from "../../apps/server/src/ledger/event-store.js";
import { allEvidence, loadCorpus, ROOT } from "./corpus.js";

const corpus = loadCorpus();
try {
  const evidence = allEvidence(corpus.file);
  const entities = temporalEntities(corpus.store);
  const inventory = entities.map((entity) => {
    const rows = evidence.filter((e) => e.vendor.toLowerCase() === entity.vendor.toLowerCase() && [entity.name, ...entity.aliases].some((n) => eventMentions(n, e.title + "\n" + e.product + "\n" + e.excerpt)));
    return { ...entity, observations: rows.length, sources: [...new Set(rows.map((e) => e.sourceId))], documents: new Set(rows.map((e) => e.documentId)).size, observationDates: [...new Set(rows.map((e) => e.observedAt.slice(0, 10)))], publishedDates: [...new Set(rows.map((e) => e.publishedAt).filter(Boolean))].sort(), priceRows: rows.filter((e) => e.kind === "price").length, eventRows: rows.filter((e) => e.kind === "event").length };
  }).sort((a, b) => b.eventRows - a.eventRows || b.documents - a.documents);
  mkdirSync(path.join(ROOT, ".local"), { recursive: true });
  writeFileSync(path.join(ROOT, ".local/evidence.json"), JSON.stringify(evidence, null, 2) + "\n");
  writeFileSync(path.join(ROOT, ".local/inventory.json"), JSON.stringify(inventory, null, 2) + "\n");
  console.log(JSON.stringify({ corpusSha256: corpus.corpusSha256, index: corpus.store.temporal.status(), entities: entities.length, candidates: inventory.filter((e) => e.eventRows).slice(0, 30) }, null, 2));
} finally { corpus.store.close(); }
