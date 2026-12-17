import { EventEmitter } from "node:events";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { app, type BrowserWindow, type PowerMonitor } from "electron";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { logDiagnostic } from "../crashLog";
import { installMainWindowDiagnostics, observeMainLoopDelays } from "./mainWindowDiagnostics";

vi.mock("electron", () => ({ app: { getPath: vi.fn() } }));

let root: string;
let file: string;
beforeEach(async () => {
  root = await fs.mkdtemp(path.join(os.tmpdir(), "dopi-window-events-"));
  file = path.join(root, "logs", "oxlyc-crash.log");
  vi.mocked(app.getPath).mockReturnValue(path.dirname(file));
});
afterEach(async () => {
  vi.restoreAllMocks();
  vi.useRealTimers();
  await fs.rm(root, { recursive: true, force: true });
});

function openWindow() {
  const window = Object.assign(new EventEmitter(), { webContents: new EventEmitter() });
  installMainWindowDiagnostics(window as unknown as BrowserWindow);
  return window;
}

it("records a late main loop tick once, excludes sleep, and detaches on quit", async () => {
  vi.useFakeTimers({ toFake: ["setInterval", "clearInterval"] });
  const power = new EventEmitter();
  const clock = vi.spyOn(performance, "now").mockReturnValue(0);
  const stop = observeMainLoopDelays(power as unknown as PowerMonitor);
  clock.mockReturnValue(3700);
  vi.advanceTimersByTime(1000);
  power.emit("suspend");
  clock.mockReturnValue(60000);
  vi.advanceTimersByTime(1000);
  power.emit("resume");
  clock.mockReturnValue(61000);
  vi.advanceTimersByTime(1000);
  stop();
  expect(power.eventNames()).toEqual([]);
  expect(vi.getTimerCount()).toBe(0);
  expect(await events()).toEqual(["[main-loop] delayMs=2700", "[test] end"]);
});

async function events() {
  await logDiagnostic("test", "end");
  return (await fs.readFile(file, "utf8")).trim().split("\n")
    .map(line => line.slice(line.indexOf("] ") + 2));
}

it("logs only one start and recovery per stall, with time since focus but no page data", async () => {
  const window = openWindow();
  const clock = vi.spyOn(performance, "now").mockReturnValue(0);
  window.emit("focus");
  window.webContents.emit("responsive");
  clock.mockReturnValue(300);
  window.webContents.emit("unresponsive");
  clock.mockReturnValue(600);
  window.webContents.emit("unresponsive");
  window.webContents.emit("responsive");
  window.webContents.emit("responsive");
  window.emit("blur");
  window.webContents.emit("unresponsive");
  clock.mockReturnValue(900);
  window.webContents.emit("render-process-gone", {}, { reason: "oom", exitCode: -7, url: "private" });
  window.webContents.emit("responsive");
  expect(await events()).toEqual([
    "[main-window] unresponsive sinceFocusMs=300",
    "[main-window] responsive unresponsiveMs=300",
    "[main-window] unresponsive",
    "[main-window] render-process-gone reason=oom exitCode=-7 unresponsiveMs=300",
    "[test] end",
  ]);
});

it("ignores clean exits and admits only known reasons and numeric codes", async () => {
  const { webContents } = openWindow();
  webContents.emit("render-process-gone", {}, { reason: "clean-exit", exitCode: 0 });
  webContents.emit("render-process-gone", {}, { reason: "crashed", exitCode: 0 });
  webContents.emit("render-process-gone", {}, { reason: "private data", exitCode: "secret" });
  expect(await events()).toEqual([
    "[main-window] render-process-gone reason=crashed exitCode=0",
    "[main-window] render-process-gone reason=unknown",
    "[test] end",
  ]);
});

it("recovers from a failed write and rolls over the same bounded log", async () => {
  vi.mocked(app.getPath).mockImplementationOnce(() => { throw new Error("unavailable"); });
  await logDiagnostic("test", "dropped");
  await fs.mkdir(path.dirname(file), { recursive: true });
  await fs.writeFile(file, "x".repeat(2 * 1024 * 1024 + 1));
  await logDiagnostic("test", "next");
  expect(await events()).toEqual(["[test] next", "[test] end"]);
  expect((await fs.stat(file)).size).toBeLessThan(256);
});
