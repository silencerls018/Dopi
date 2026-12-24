import { ipcMain } from "electron";
import { runTaskWithIdempotency } from "../submissionLedger";
import { runTaskIpcGuard } from "./taskIpcGuard";
import { grantTaskSpend } from "../grantTaskSpend";
import { textProgressReporter } from "../ai/textStreamIpc";

export function registerGenerationTaskIpc(loadRuntimeModule: () => Promise<typeof import("../runtime")>): void {
  // 估价不产生生成授权。
  ipcMain.handle("oxlyc:tasks:preview-cost", async (_event, payload) => {
    const { previewGenerationCost } = await import("../catalog/generationCost");
    return previewGenerationCost(payload);
  });
  ipcMain.handle("oxlyc:tasks:grant-spend", (_event, payload) => grantTaskSpend(payload));
  // 提交幂等包在 IPC 边界：渲染层每次提交（含控制器重试）都经此，同 idempotencyKey 的提交内核 at-most-once
  // （堵「提交瞬间丢回执 → 重试 → 二次下单」；query 类 oxlyc:tasks:result 不包，查结果本就免费）。
  ipcMain.handle("oxlyc:tasks:run", (event, payload, progressId?: string) =>
    runTaskIpcGuard(payload, async () => {
      const { runTask } = await loadRuntimeModule();
      const { recordCanvasImageSubmission } = await import('./canvasImageSubmissions');
      return runTaskWithIdempotency(payload, () => recordCanvasImageSubmission(payload, () => runTask(payload, textProgressReporter(event.sender, progressId))));
    }),
  );
  ipcMain.handle("oxlyc:tasks:result", (_event, payload) =>
    runTaskIpcGuard(payload, async () => {
      const { fetchTaskResult } = await loadRuntimeModule();
      const { queryCanvasImageSubmission } = await import('./canvasImageSubmissions');
      return queryCanvasImageSubmission(payload, fetchTaskResult);
    }),
  );
}
