import { open, realpath } from "node:fs/promises";
import path from "node:path";
import { bad } from "../http-error.js";

const PREVIEW_BYTES = 400_000;
export async function readRawPreview(dataDir: string, file: string): Promise<string> {
  if (!file) throw bad(404, "RAW_NOT_FOUND", "这次记录没有保存原始响应。");
  const [root, resolved] = await Promise.all([realpath(path.join(dataDir, "raw")), realpath(file)]).catch(() => { throw bad(404, "RAW_NOT_FOUND", "原始响应文件不见了。"); });
  const relative = path.relative(root, resolved);
  if (!relative || relative === ".." || relative.startsWith(".." + path.sep) || path.isAbsolute(relative)) throw bad(404, "RAW_NOT_FOUND", "原始响应不在数据目录内。");
  const handle = await open(resolved, "r");
  try {
    const stat = await handle.stat();
    if (!stat.isFile()) throw bad(404, "RAW_NOT_FOUND", "原始响应文件不见了。");
    const buffer = Buffer.alloc(Math.min(stat.size, PREVIEW_BYTES));
    const { bytesRead } = await handle.read(buffer, 0, buffer.length, 0);
    return buffer.subarray(0, bytesRead).toString("utf8") + (stat.size > PREVIEW_BYTES ? "\n\n…（原文较长，这里只预览前 400000 字节）" : "");
  } finally { await handle.close(); }
}
