import { EventEmitter } from "node:events";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { logDiagnostic } from "../crashLog";
import { listWorkspaceFilesForProject } from "./workspaceFileScan";

const calls = vi.hoisted(() => vi.fn());
vi.mock("../crashLog", () => ({ logDiagnostic: vi.fn() }));
vi.mock("node:worker_threads", () => ({
  Worker: class extends EventEmitter {
    unref = vi.fn();
    terminate = vi.fn().mockResolvedValue(1);
    constructor(file: string, options: unknown) {
      super();
      calls(this, file, options);
    }
  },
}));

const root = (id: string) => id === "missing" ? null : "/verified/" + id;
const scan = (projectId: string) => listWorkspaceFilesForProject({ projectId }, root);
const result = { items: [], truncated: false };
const worker = (i = 0) => calls.mock.calls[i][0];
beforeEach(() => { vi.clearAllMocks(); });
afterEach(() => { vi.useRealTimers(); });

it("uses only the verified project directory, never renderer-supplied paths or hidden-file flags", async () => {
  await expect(scan("   ")).rejects.toThrow("projectId");
  await expect(scan("missing")).rejects.toThrow("unavailable");
  expect(calls).not.toHaveBeenCalled();
  const pending = listWorkspaceFilesForProject({
    projectId: " p ", rootPath: "/wrong", includeHidden: true, limit: 27,
  }, root);
  expect(calls.mock.calls[0][1]).toMatch(/workspaceFileScanWorker\.js$/);
  expect(calls.mock.calls[0][2]).toEqual({ workerData: { rootPath: "/verified/p", maxFiles: 27 } });
  expect(worker().unref).toHaveBeenCalledOnce();
  worker().emit("message", result);
  worker().emit("exit", 0);
  await expect(pending).resolves.toEqual(result);
  expect(logDiagnostic).not.toHaveBeenCalled();
});

it("isolates simultaneous projects and lets a queued refresh read newly added files", async () => {
  const a = scan("a"), b = scan("b"), refresh = scan("a");
  expect(calls).toHaveBeenCalledTimes(2);
  worker(1).emit("message", { ...result, truncated: true });
  await expect(b).resolves.toMatchObject({ truncated: true });
  expect(calls).toHaveBeenCalledTimes(3);
  expect(calls.mock.calls[2][2].workerData.rootPath).toBe("/verified/a");
  worker().emit("message", result);
  worker(2).emit("message", { items: [{ name: "new.png" }], truncated: false });
  await expect(a).resolves.toEqual(result);
  await expect(refresh).resolves.toMatchObject({ items: [{ name: "new.png" }] });
});

it("rejects a stale snapshot after the project moves while being scanned", async () => {
  let folder = "/before";
  const pending = listWorkspaceFilesForProject({ projectId: "a" }, () => folder);
  folder = "/after";
  worker().emit("message", result);
  await expect(pending).rejects.toThrow("changed");
});

it("rejects worker failures without leaking file names or returning an empty tree", async () => {
  calls.mockImplementationOnce(() => { throw new Error("private path"); });
  await expect(scan("a")).rejects.toThrow("刷新失败");
  const failed = scan("b");
  worker(1).emit("error", new Error("private path"));
  worker(1).emit("exit", 1);
  await expect(failed).rejects.toThrow("刷新失败");
  const exited = scan("c");
  worker(2).emit("exit", 0);
  await expect(exited).rejects.toThrow("刷新失败");
  expect(vi.mocked(logDiagnostic).mock.calls).toEqual([
    ["workspace-scan", "start-failed"], ["workspace-scan", "worker-error"], ["workspace-scan", "early-exit code=0"],
  ]);
});

it("terminates a timed out scan and releases its slot for a retry", async () => {
  vi.useFakeTimers();
  const pending = scan("a");
  vi.advanceTimersByTime(120_000);
  await expect(pending).rejects.toThrow("刷新失败");
  expect(worker().terminate).toHaveBeenCalledOnce();
  const retry = scan("a");
  worker(1).emit("message", result);
  await expect(retry).resolves.toEqual(result);
  expect(vi.getTimerCount()).toBe(0);
});
