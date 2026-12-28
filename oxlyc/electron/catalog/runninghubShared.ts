// Shared transport for RunningHub image and video tasks.
import type { HttpOperation } from "./types";

/** RunningHub 供应商种子（裸 baseUrl 到 /openapi/v2 + bearer）。 */
export const RUNNINGHUB_VENDOR_SEED = {
  key: "runninghub",
  name: "RunningHub",
  baseUrl: "https://www.runninghub.cn/openapi/v2",
  authType: "bearer" as const,
  authHeader: "Authorization",
} as const;

// 状态动词 → 我们三态。RunningHub 返大写；matcher 大小写不确定 → 大小写都列（防 casing，不脑补一种）。
// 导出供 runninghubVideos 等同 vendor 文件复用（P1：轮询/状态映射单源，不每个文件重声明）。
export const RUNNINGHUB_STATUS_MAPPING: Record<string, string[]> = {
  queued: ["QUEUED", "CREATE", "PENDING", "queued", "create", "pending"],
  running: ["RUNNING", "running"],
  succeeded: ["SUCCESS", "success"],
  failed: ["FAILED", "CANCEL", "ERROR", "failed", "cancel", "error"],
};

// 轮询 op（所有 RunningHub 模型共用）。响应**扁平**（2026-06-27 真 API 实测确认，非 {code,data} 信封）：
// {taskId, status, results:[{fileUrl,fileType}], errorCode, errorMessage}。
export const RUNNINGHUB_QUERY_OP: HttpOperation = {
  method: "POST",
  path: "/query",
  headers: { Authorization: "Bearer {{user_api_key}}", "Content-Type": "application/json" },
  body: { taskId: "{{providerMeta.task_id}}" },
  response_mapping: {
    task_id: "taskId",
    status: "status",
    assets: ["results[*].url", "results[*].fileUrl"],
    error_message: "errorMessage",
  },
};

export const RUNNINGHUB_HDR = { Authorization: "Bearer {{user_api_key}}", "Content-Type": "application/json" };
