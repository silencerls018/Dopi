export type ComfyQueueEntry = [number, string, Record<string, unknown>, Record<string, unknown>, ...unknown[]];
export type ComfyQueue = { queue_running?: ComfyQueueEntry[]; queue_pending?: ComfyQueueEntry[] };
export type ComfyStats = { system?: { comfyui_version?: string; argv?: string[] } };
export type ComfyHistoryEntry = {
  prompt?: ComfyQueueEntry;
  status?: { status_str?: string; messages?: Array<[string, { exception_message?: string }]> };
  outputs?: Record<string, unknown>;
};
export type ComfyHistory = Record<string, ComfyHistoryEntry>;
export function objectValue(value: unknown): Record<string, unknown> {
  return value && typeof value === 'object' && !Array.isArray(value) ? value as Record<string, unknown> : {};
}
export function comfyError(value: unknown): string {
  return typeof value === 'string' ? value : String(objectValue(value).message || JSON.stringify(value));
}
