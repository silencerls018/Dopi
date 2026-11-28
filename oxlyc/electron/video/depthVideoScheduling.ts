import os from "node:os";
import { performance } from "node:perf_hooks";
import { setTimeout as delay } from "node:timers/promises";

// One queue per Electron main process, shared by all windows and projects.
export function createDepthJobQueue() {
  let tail: Promise<unknown> = Promise.resolve();
  return <T>(task: () => Promise<T>): Promise<T> => {
    const job = tail.then(task);
    tail = job.catch(() => undefined);
    return job;
  };
}

export function lowerDepthProcessPriority(pid: number | undefined = process.pid): void {
  if (!pid) return;
  try {
    os.setPriority(pid, os.constants.priority.PRIORITY_BELOW_NORMAL);
  } catch {
    // Priority is best effort; thread limits and inference pacing still apply.
  }
}

// The bundled ONNX graphs require 32-frame windows. Leave at least one window's
// runtime idle before submitting another, so we do not continuously saturate the
// display GPU. This cannot preempt a window or impose a hard GPU utilization cap.
export function createDepthInferencePacer() {
  let nextStart = 0;
  return async <T>(infer: () => Promise<T>): Promise<T> => {
    const remaining = nextStart - performance.now();
    if (remaining > 0) await delay(remaining);
    const started = performance.now();
    const result = await infer();
    const finished = performance.now();
    nextStart = finished + Math.max(100, finished - started);
    return result;
  };
}
