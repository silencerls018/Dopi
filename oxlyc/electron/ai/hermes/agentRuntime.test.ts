import { describe, expect, it, vi } from "vitest";
import { runHermesAgentTurn, type HermesRuntimeClient } from "./agentRuntime";
import type { HermesRunEvent, HermesRunStatus } from "./types";
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { canvasCatalogGuard, CanvasCatalogUnavailableError, canvasCatalogUnavailableMessage, canvasConnectionStoppedMessage, withCanvasCatalogRecovery } from './canvasCatalogGuard';

it('retries the same turn at most once after a confirmed catalog reload', async () => {
  const unavailable = new CanvasCatalogUnavailableError();
  const reload = vi.fn(async () => true);
  const run = vi.fn().mockRejectedValue(unavailable);
  const controller = new AbortController();
  await expect(withCanvasCatalogRecovery(run, reload, controller.signal)).rejects.toBe(unavailable);
  expect(run).toHaveBeenCalledTimes(2);
  expect(reload).toHaveBeenCalledOnce();
  run.mockClear();
  reload.mockImplementationOnce(async () => { controller.abort(); return true; });
  await expect(withCanvasCatalogRecovery(run, reload, controller.signal)).rejects.toMatchObject({ name: 'AbortError' });
  expect(run).toHaveBeenCalledOnce();
});

function status(patch: Partial<HermesRunStatus> = {}): HermesRunStatus {
  return { object: "hermes.run", runId: "run_abc", status: "completed", output: "完整回答", ...patch };
}

function runtime(events: HermesRunEvent[], finalStatus = status()): HermesRuntimeClient & {
  startRun: ReturnType<typeof vi.fn>;
  streamRun: ReturnType<typeof vi.fn>;
  stopRun: ReturnType<typeof vi.fn>;
} {
  return {
    startRun: vi.fn(async () => ({ runId: "run_abc", status: "started" })),
    streamRun: vi.fn(async (_runId: string, onEvent: (event: HermesRunEvent) => void | Promise<void>) => {
      for (const event of events) await onEvent(event);
      return finalStatus;
    }),
    stopRun: vi.fn(async () => status({ status: "stopping" })),
  };
}

describe("runHermesAgentTurn", () => {
  it.each([
    [JSON.stringify({ calls: 3, seconds: 57, cause: 'video_locked_or_pending' }), '连续 3 次调用被拒绝，Hermes 已暂停调用约 57 秒。本轮有视频节点因锁定或任务未完成'],
    [JSON.stringify({ calls: 3, seconds: 57, cause: 'private node title' }), '已暂停调用约 57 秒。请先查看执行记录'],
    ['malformed receipt', '连续多次调用被拒绝'],
  ])('reports a reachable but paused canvas tool without replaying prior work', async (body, expected) => {
    const home = fs.mkdtempSync(path.join(os.tmpdir(), 'dopi-canvas-paused-'));
    const guard = canvasCatalogGuard(home, 'canvas_0123456789abcdef0000_v9', 'oxlyc_scene_canvas');
    try {
      const nonce = guard.instruction.split(' ')[3];
      fs.writeFileSync(path.join(home, '.dopi-canvas-paused-' + nonce), body);
      const reload = vi.fn(async () => true);
      const run = vi.fn(async () => guard.verify('模型返回的任意文字', true));
      await expect(withCanvasCatalogRecovery(run, reload, new AbortController().signal)).rejects.toThrow(expected);
      expect(guard.hasLocalFailure()).toBe(true);
      expect(run).toHaveBeenCalledOnce();
      expect(reload).not.toHaveBeenCalled();
    } finally {
      guard.dispose();
      expect(fs.readdirSync(home)).toEqual([]);
      fs.rmdirSync(home);
    }
  });
  it('reports an interrupted canvas connection as a failed turn without replaying paid work', async () => {
    const home = fs.mkdtempSync(path.join(os.tmpdir(), 'dopi-canvas-stop-'));
    const guard = canvasCatalogGuard(home, 'canvas_0123456789abcdef0000_v9', 'oxlyc_scene_canvas');
    try {
      const nonce = guard.instruction.split(' ')[3];
      fs.writeFileSync(path.join(home, '.dopi-canvas-stopped-' + nonce), '');
      const reload = vi.fn(async () => true);
      const run = vi.fn(async () => guard.verify(canvasConnectionStoppedMessage, true));
      await expect(withCanvasCatalogRecovery(run, reload, new AbortController().signal)).rejects.toThrow(canvasConnectionStoppedMessage);
      expect(guard.hasLocalFailure()).toBe(true);
      expect(run).toHaveBeenCalledOnce();
      expect(reload).not.toHaveBeenCalled();
    } finally {
      guard.dispose();
      expect(fs.readdirSync(home)).toEqual([]);
      fs.rmdirSync(home);
    }
  });
  it.each([[true, false], [false, false], [true, true]])('requires a local receipt and no executed tools for a catalog retry (receipt=%s, executed=%s)', async (receipt, executed) => {
    const profileHome = fs.mkdtempSync(path.join(os.tmpdir(), 'dopi-catalog-check-'));
    const events: HermesRunEvent[] = executed ? [{ type: 'tool-started', runId: 'run_abc', tool: 'create' }] : [];
    for (const delta of [canvasCatalogUnavailableMessage.slice(0, 7), canvasCatalogUnavailableMessage.slice(7)]) {
      events.push({ type: 'content', runId: 'run_abc', delta });
    }
    const client = runtime(events, status({ output: canvasCatalogUnavailableMessage }));
    client.startRun.mockImplementationOnce(async ({ instructions }: { instructions: string }) => {
      const nonce = /\[Dopi canvas tools ([\da-f-]{36}) /.exec(instructions)?.[1];
      expect(nonce).toBeTruthy();
      if (receipt) fs.writeFileSync(path.join(profileHome, '.dopi-missing-catalog-' + nonce), '');
      return { runId: 'run_abc', status: 'started' };
    });
    try {
      const emit = vi.fn();
      const error = await runHermesAgentTurn(client, { prompt: '建子项目', sessionId: 's', sessionKey: 's',
        canvasCatalogCheck: { profileHome, server: 'canvas_0123456789abcdef0000_v5', tool: 'oxlyc_scene_canvas' } }, { emit }).catch(e => e);
      expect(error.message).toBe(canvasCatalogUnavailableMessage);
      expect(error instanceof CanvasCatalogUnavailableError).toBe(receipt && !executed);
      expect(emit.mock.calls.filter(([event]) => event.type === 'content-delta')).toHaveLength(receipt ? 0 : 2);
      expect(fs.readdirSync(profileHome)).toEqual([]);
    } finally { fs.rmdirSync(profileHome); }
  });

  it("forwards tool completion and tool failure instead of leaving a running label", async () => {
    const client = runtime([
      { type: "tool-started", runId: "run_abc", tool: "skill_view" },
      { type: "tool-completed", runId: "run_abc", tool: "skill_view", error: false },
      { type: "tool-completed", runId: "run_abc", tool: "terminal", error: true },
    ]);
    const emitted: unknown[] = [];
    await runHermesAgentTurn(client, { prompt: "test", sessionId: "s", sessionKey: "s" }, { emit: (event) => emitted.push(event) });
    expect(emitted).toEqual([
      { type: "runtime-status", status: "tool-running", label: "skill_view" },
      { type: "runtime-status", status: "tool-completed", label: "skill_view" },
      { type: "runtime-status", status: "tool-error", label: "terminal" },
    ]);
  });
  it("maps deltas and snake-case usage into oxlyc's stable result", async () => {
    const client = runtime([
      { type: "content", runId: "run_abc", delta: "完整" },
      { type: "content", runId: "run_abc", delta: "回答" },
    ], status({ usage: { input_tokens: 100, output_tokens: 20, total_tokens: 120 } }));
    const emitted: unknown[] = [];
    const result = await runHermesAgentTurn(client, {
      prompt: "分析这场戏",
      instructions: "你是导演",
      sessionId: "thread-1",
      sessionKey: "oxlyc:project:creation:director:thread-1",
    }, { emit: (event) => emitted.push(event) });
    expect(emitted).toEqual([
      { type: "content-delta", delta: "完整" },
      { type: "content-delta", delta: "回答" },
    ]);
    expect(result).toMatchObject({
      id: "run_abc",
      text: "完整回答",
      usage: { promptTokens: 100, completionTokens: 20, totalTokens: 120 },
      finishReason: "stop",
    });
  });

  it("fails closed and stops when Hermes requests host-tool approval", async () => {
    const client = runtime([{ type: "approval-request", runId: "run_abc", request: { command: "redacted" } }]);
    await expect(runHermesAgentTurn(client, {
      prompt: "修改项目",
      sessionId: "thread-1",
      sessionKey: "session-key",
    }, { emit: () => {} })).rejects.toMatchObject({ code: "incompatible" });
    expect(client.stopRun).toHaveBeenCalledWith("run_abc");
  });

  it("propagates cancellation to the active Hermes run exactly once", async () => {
    const controller = new AbortController();
    let release: (() => void) | undefined;
    const client = runtime([]);
    client.streamRun.mockImplementation(async () => {
      await new Promise<void>((resolve) => { release = resolve; });
      return status({ status: "cancelled" });
    });
    const pending = runHermesAgentTurn(client, {
      prompt: "继续",
      sessionId: "thread-1",
      sessionKey: "session-key",
    }, { emit: () => {}, abortSignal: controller.signal });
    await vi.waitFor(() => expect(client.streamRun).toHaveBeenCalledOnce());
    controller.abort();
    release?.();
    await expect(pending).rejects.toMatchObject({ name: "AbortError" });
    expect(client.stopRun).toHaveBeenCalledTimes(1);
  });

  it.each([true, false])('resolves the exact native approval without interrupting the run (%s)', async (approved) => {
    const client = runtime([{ type: 'approval-request', runId: 'run_abc', request: { request_id: 'req-1', command: 'redacted' } }]);
    const respondRunApproval = vi.fn(async () => {});
    const onApproval = vi.fn(async () => approved);
    const result = await runHermesAgentTurn({ ...client, respondRunApproval }, {
      prompt: 'test', sessionId: 's', sessionKey: 's', toolMode: 'native',
    }, { emit: () => {}, onApproval });
    expect(onApproval).toHaveBeenCalledWith({ request_id: 'req-1', command: 'redacted' });
    expect(respondRunApproval).toHaveBeenCalledWith('run_abc', 'req-1', approved ? 'once' : 'deny', undefined);
    expect(client.stopRun).not.toHaveBeenCalled();
    expect(result.text).toBe('完整回答');
  });

  it("surfaces failed terminal status", async () => {
    const client = runtime([], status({ status: "failed", error: "provider unavailable" }));
    await expect(runHermesAgentTurn(client, {
      prompt: "继续",
      sessionId: "thread-1",
      sessionKey: "session-key",
    }, { emit: () => {} })).rejects.toThrow("provider unavailable");
  });
});
