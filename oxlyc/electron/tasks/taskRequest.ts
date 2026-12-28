import { isRetiredModelTask, type ProfileKind } from "../catalog/types";
import { trim } from "../jsonUtils";

export type TaskRequest = {
  kind: ProfileKind;
  prompt: string;
  negativePrompt?: string;
  seed?: number;
  width?: number;
  height?: number;
  steps?: number;
  cfgScale?: number;
  extras?: Record<string, unknown>;
};

// Older projects may contain these tasks. Reading a result is safe, submitting it again isn't.
export function readTaskSubmission(payload: unknown): { vendorKey: string; request: TaskRequest } {
  const raw = payload as { vendor?: string; request?: TaskRequest } | null;
  const vendorKey = trim(raw?.vendor);
  const request = raw?.request;
  if (!vendorKey || !request) throw new Error("vendor and request are required");
  if (isRetiredModelTask(request.kind)) throw new Error("3D 模型生成已移除，原有文件仍可下载。");
  return { vendorKey, request };
}
