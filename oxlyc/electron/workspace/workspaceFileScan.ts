import path from "node:path";
import { Worker } from "node:worker_threads";
import { logDiagnostic } from "../crashLog";
import type { WorkspaceFileListResult } from "./workspaceFileIndex";

// The renderer already coalesces readers per project. Limit simultaneous disk
// walks across windows without sharing a stale result with an upload refresh.
const waiting: Array<() => void> = [];
let available = 2;

function scanFailure(reason: string) {
  void logDiagnostic("workspace-scan", reason);
  return new Error("项目文件列表刷新失败，请重试。");
}

function runScan(rootPath: string, maxFiles?: number): Promise<WorkspaceFileListResult> {
  return new Promise((resolve, reject) => {
    let worker: Worker;
    try {
      worker = new Worker(path.join(__dirname, "workspaceFileScanWorker.js"), {
        workerData: { rootPath, maxFiles },
      });
    } catch {
      reject(scanFailure("start-failed"));
      return;
    }
    let settled = false;
    const fail = (reason: string) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      reject(scanFailure(reason));
    };
    const timer = setTimeout(() => {
      fail("timeout");
      void worker.terminate().catch(() => {});
    }, 120_000);
    timer.unref();
    worker.once("message", (result: WorkspaceFileListResult) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      resolve(result);
    });
    worker.once("messageerror", () => fail("invalid-message"));
    worker.once("error", () => fail("worker-error"));
    worker.once("exit", code => fail("early-exit code=" + code));
    worker.unref();
  });
}

export async function listWorkspaceFilesForProject(
  payload: unknown,
  projectDirById: (id: string) => string | null,
): Promise<WorkspaceFileListResult> {
  const request = payload as { projectId?: unknown; limit?: unknown } | null;
  const projectId = String(request?.projectId || "").trim();
  if (!projectId) throw new Error("projectId is required");
  if (available > 0) available--;
  else await new Promise<void>(resolve => waiting.push(resolve));
  try {
    const rootPath = projectDirById(projectId);
    if (!rootPath) throw new Error("Project folder is unavailable");
    const result = await runScan(rootPath, typeof request?.limit === "number" ? request.limit : undefined);
    // A folder can be moved or removed from the library while a scan runs.
    if (projectDirById(projectId) !== rootPath) throw new Error("Project folder changed during scan");
    return result;
  } finally {
    const next = waiting.shift();
    if (next) next();
    else available++;
  }
}
