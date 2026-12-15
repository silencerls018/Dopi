import type { HttpOperation } from "./types";

export const TAPNOW_VENDOR = {
  key: "tapnow",
  name: "TapNow",
  baseUrl: "local://tapnow",
  authType: "bearer" as const,
  enabled: true,
};
const op = (action: "create" | "query"): HttpOperation => ({
  method: "PROCESS",
  path: "tapnow:generate",
  process: { bin: "tapnow", parser: "tapnow-mcp", args: [action] },
  response_mapping: {
    task_id: "submit_id",
    status: "gen_status",
    image_url: "outputs",
    video_url: "outputs",
    audio_url: "outputs",
    error_message: "fail_reason",
  },
  provider_meta_mapping: { task_id: "submit_id" },
});
export const TAPNOW_MAPPINGS = (
  ["text_to_image", "image_edit", "text_to_video", "image_to_video", "text_to_audio"] as const
).map((taskKind) => ({
  id: `seed-tapnow-${taskKind}`,
  taskKind,
  vendorKey: TAPNOW_VENDOR.key,
  name: `TapNow · ${taskKind}`,
  create: op("create"),
  query: op("query"),
  statusMapping: { succeeded: ["succeeded"], failed: ["failed"], running: ["running"], queued: ["queued"] },
}));
