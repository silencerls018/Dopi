import type { BrowserWindow, PowerMonitor, RenderProcessGoneDetails } from "electron";
import { logDiagnostic } from "../crashLog";

const exitReasons = new Set<RenderProcessGoneDetails["reason"]>([
  "abnormal-exit", "killed", "crashed", "oom", "launch-failed", "integrity-failure", "memory-eviction",
]);

// Renderer events cannot report a blocked main thread. Measure late ticks
// independently, excluding machine sleep and without keeping the app alive.
export function observeMainLoopDelays(power: PowerMonitor): () => void {
  const interval = 1000;
  let previous: number | undefined = performance.now();
  const suspend = () => { previous = undefined; };
  const resume = () => { previous = performance.now(); };
  power.on("suspend", suspend);
  power.on("resume", resume);
  const timer = setInterval(() => {
    if (previous === undefined) return;
    const now = performance.now();
    const delay = now - previous - interval;
    previous = now;
    if (delay >= 2000) void logDiagnostic("main-loop", `delayMs=${Math.round(delay)}`);
  }, interval);
  timer.unref();
  return () => {
    clearInterval(timer);
    power.removeListener("suspend", suspend);
    power.removeListener("resume", resume);
  };
}

/** Observe the main renderer only. Never query its page, reload it or discard a draft. */
export function installMainWindowDiagnostics(window: BrowserWindow): void {
  const contents = window.webContents;
  let focusedAt: number | undefined;
  let stalledAt: number | undefined;
  window.on("focus", () => { focusedAt = performance.now(); });
  window.on("blur", () => { focusedAt = undefined; });

  contents.on("unresponsive", () => {
    if (stalledAt !== undefined) return;
    stalledAt = performance.now();
    const focus = focusedAt === undefined ? "" : ` sinceFocusMs=${Math.round(stalledAt - focusedAt)}`;
    void logDiagnostic("main-window", `unresponsive${focus}`);
  });
  contents.on("responsive", () => {
    if (stalledAt === undefined) return;
    const elapsed = Math.round(performance.now() - stalledAt);
    stalledAt = undefined;
    void logDiagnostic("main-window", `responsive unresponsiveMs=${elapsed}`);
  });
  contents.on("render-process-gone", (_event, details) => {
    const stall = stalledAt === undefined ? "" : ` unresponsiveMs=${Math.round(performance.now() - stalledAt)}`;
    stalledAt = undefined;
    if (details.reason === "clean-exit") return;
    const reason = exitReasons.has(details.reason) ? details.reason : "unknown";
    const code = Number.isInteger(details.exitCode) ? ` exitCode=${details.exitCode}` : "";
    void logDiagnostic("main-window", `render-process-gone reason=${reason}${code}${stall}`);
  });
}
