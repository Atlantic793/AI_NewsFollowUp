import { request } from "./api";
import type { RunState } from "./types";

export async function startRun(ids?: readonly string[]): Promise<void> {
  await request("/api/ledger/run", { method: "POST", body: JSON.stringify(ids ? { ids } : {}) });
}

export async function retryNetworkFailures(): Promise<void> {
  await request("/api/ledger/run", { method: "POST", body: JSON.stringify({ retryNetworkOnly: true }) });
}

export async function waitRun(onTick?: (run: RunState) => void, signal?: AbortSignal): Promise<void> {
  for (let attempt = 0; attempt < 400; attempt += 1) {
    if (signal?.aborted) throw new Error("采集进度轮询已取消。");
    const body = await request<{ run: RunState }>("/api/ledger/run/status", { signal });
    onTick?.(body.run);
    if (body.run.state !== "running") {
      if (body.run.error) throw new Error(body.run.error);
      return;
    }
    await new Promise<void>((resolve, reject) => {
      const finish = () => { signal?.removeEventListener("abort", cancel); resolve(); };
      const cancel = () => { window.clearTimeout(timer); reject(new Error("采集进度轮询已取消。")); };
      const timer = window.setTimeout(finish, 1500);
      signal?.addEventListener("abort", cancel, { once: true });
      if (signal?.aborted) cancel();
    });
  }
  throw new Error("这一轮太久了，采集页还能看到进度。");
}
