/** 独立演示：所有模型与数值均为虚构。只允许写入明确指定的空目录。 */
import { existsSync, mkdirSync, readdirSync, writeFileSync } from "node:fs";
import path from "node:path";
import { LedgerStore } from "../apps/server/src/ledger/store.js";
import { seedTemporalDemo } from "../apps/server/test/fixtures/temporal.js";

const target = process.argv[2];
if (!target) throw new Error("用法：npx tsx scripts/seed-temporal-demo.ts <新的空数据目录>");
const dir = path.resolve(target);
if (existsSync(dir) && readdirSync(dir).length) throw new Error("演示目录必须为空，避免覆盖已有数据。");
mkdirSync(dir, { recursive: true });
const store = new LedgerStore(path.join(dir, "headline.sqlite"));
try {
  seedTemporalDemo(store);
  writeFileSync(path.join(dir, "虚构演示数据.txt"), "本目录用于时序 RAG 验收。model-a、价格、日期与限制均为虚构，不能作为厂商事实。\n", "utf8");
  console.log(JSON.stringify({ dataDir: dir, fictional: true, index: store.temporal.status(), query: "model-a 在2026年11月8—22日的输入价格和调用限制有哪些变化，哪些已经生效？" }, null, 2));
} finally { store.close(); }
