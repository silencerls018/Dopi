import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { expect, it } from 'vitest';
import type { RpcLaunch } from '../codexAgent/rpcClient';
import { readCanvas, type CanvasSnapshot } from '../../capabilityCore/canvasGraph';
import { assertCanvasAssistantTurn, scopedCanvasParams } from '../../capabilityCore/canvasAssistantScope';
import { runMiniMaxCanvasTurn } from './minimaxRuntime';
import { resolveMiniMaxCanvasEntry, miniMaxConfig } from './minimaxAcp';
import { nativeCanvasSessionStore } from './sessionStore';
import type { NativeCanvasTurnInput } from './runtime';

/** Explicit opt-in after verifying native extensions have no automatic hooks.
 * Real official ACP/model calls; only the synthetic read capability exists, no media/edit/user-project gateway. */
it.skipIf(process.env.OXLYC_MINIMAX_CANVAS_SMOKE !== '1')('reads a synthetic canvas and cold-resumes the same official MiniMax session', async () => {
  expect(process.env.OXLYC_MINIMAX_SMOKE_HOOKS_REVIEWED).toBe('1');
  expect(resolveMiniMaxCanvasEntry()).toBeTruthy();
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'oxlyc-minimax-live-'));
  const document: CanvasSnapshot = { capabilityCanvasId: 'minimax-synthetic', edges: [], groups: [], nodes: [
    { id: 'fixture-a', kind: 'image', title: 'Synthetic A', prompt: 'No media exists or can be generated.', position: { x: 0, y: 0 }, status: 'idle' },
    { id: 'fixture-b', kind: 'text', title: 'Synthetic B', prompt: 'Read-only fixture.', position: { x: 400, y: 0 }, status: 'idle' },
  ] };
  const initial = JSON.stringify(document), calls: Array<{ name: string; at: string }> = [], reports: unknown[] = [];
  let nativeId = '';
  console.log('MINIMAX_SMOKE_STARTED', JSON.stringify({ root, at: new Date().toISOString() }));
  for (const turn of [1, 2]) {
    const controller = new AbortController(), started = performance.now();
    const hardLimit = setTimeout(() => controller.abort(new Error('Isolated MiniMax smoke exceeded 120 seconds')), 120_000);
    const approvals: Array<{ kind: string; description: string }> = [];
    const receipts: Array<Record<string, unknown>> = [];
    const input: NativeCanvasTurnInput = { agent: 'minimax', projectRoot: root, projectId: 'minimax-synthetic', canvasId: 'fixture', threadId: 'read-resume',
      model: 'auto', skills: [], signal: controller.signal,
      message: turn === 1
        ? '这是只读连接验证。请仅调用 oxlyc_read_canvas 一次，读取当前隔离测试画布，然后只回复“OK，节点数：N”（N取实际节点数）。不要使用浏览器、图片、视频或任何其他扩展；不要使用Skill、运行命令或读写本机文件；不要修改画布。'
        : '这是同一原生会话的恢复验证。只回复 OK，不调用任何工具，不使用任何Skill或扩展，不读写文件、不执行命令、不生成媒体。',
      onApproval: async approval => { approvals.push({ kind: approval.kind, description: approval.description.slice(0, 300) }); return false; },
      onEvent: event => { if (event.type === 'runtime-status') console.log('MINIMAX_SMOKE_PHASE', turn, Math.round(performance.now() - started), event.label); },
    };
    const methods = new Map<number, { method: string; configId?: string; requested?: unknown }>();
    const launch: RpcLaunch = ((...args: Parameters<typeof spawn>) => {
      const child = spawn(...args), write = child.stdin!.write.bind(child.stdin!); let buffer = '';
      child.stdin!.write = ((...values: Parameters<typeof write>) => {
        try {
          const frame = JSON.parse(String(values[0]));
          if (typeof frame.id === 'number' && ['session/new', 'session/resume', 'session/load', 'session/set_config_option', 'session/prompt'].includes(frame.method)) {
            methods.set(frame.id, { method: frame.method, configId: frame.params?.configId, requested: frame.params?.value });
          }
        } catch { /* Record only configuration metadata. */ }
        return write(...values);
      }) as typeof child.stdin.write;
      child.stdout!.on('data', chunk => {
        buffer += String(chunk); let newline: number;
        while ((newline = buffer.indexOf('\n')) >= 0) {
          const line = buffer.slice(0, newline); buffer = buffer.slice(newline + 1);
          try {
            const frame = JSON.parse(line), request = methods.get(frame.id);
            if (request && frame.result) receipts.push({ ...request, sessionId: frame.result.sessionId,
              model: miniMaxConfig(frame.result, 'model')?.currentValue,
              effort: miniMaxConfig(frame.result, 'thinkingEffort')?.currentValue,
              permissionMode: miniMaxConfig(frame.result, 'permissionMode')?.currentValue,
              stopReason: frame.result.stopReason });
          } catch { /* Do not retain native reasoning, raw tool inputs or logs. */ }
        }
      });
      return child;
    }) as RpcLaunch;
    const before = calls.length;
    try {
      const result = await runMiniMaxCanvasTurn(input, { launch, timeoutMs: 120_000, createMcpClient: () => ({
        listTools: async () => [{ name: 'oxlyc_read_canvas', description: 'Read the current isolated synthetic canvas. No other project, edit or media capability is available.',
          inputSchema: { type: 'object', properties: {}, additionalProperties: false } }],
        callTool: async (name, args) => {
          assertCanvasAssistantTurn(scopedCanvasParams(input, 'canvas.read', {}));
          if (name !== 'oxlyc_read_canvas' || (args && Object.keys(args as object).length)) throw new Error('Only the scoped synthetic canvas read with empty arguments is available');
          calls.push({ name, at: new Date().toISOString() });
          return { content: [{ type: 'text', text: JSON.stringify(readCanvas(document)) }] };
        },
      }) });
      const saved = nativeCanvasSessionStore(input).read();
      expect(saved?.nativeThreadId).toBeTruthy();
      if (turn === 1) { nativeId = saved!.nativeThreadId; expect(calls.length - before).toBe(1); expect(result.text).toMatch(/OK.*2/s); }
      else { expect(saved!.nativeThreadId).toBe(nativeId); expect(result.text.trim()).toBe('OK'); expect(calls.length).toBe(before); }
      expect(approvals).toEqual([]); expect(JSON.stringify(document)).toBe(initial);
      expect(receipts.some(value => value.configId === 'permissionMode' && value.permissionMode === 'default')).toBe(true);
      reports.push({ turn, elapsedMs: Math.round(performance.now() - started), text: result.text, nativeId, calls: calls.slice(before), approvals, receipts });
      console.log('MINIMAX_SMOKE_TURN_PASS', JSON.stringify(reports.at(-1)));
    } catch (error) {
      reports.push({ turn, elapsedMs: Math.round(performance.now() - started), error: error instanceof Error ? error.message : String(error), calls: calls.slice(before), approvals, receipts });
      throw error;
    } finally {
      clearTimeout(hardLimit);
      fs.writeFileSync(path.join(root, 'report.json'), JSON.stringify({ root, nativeId, reports }, null, 2));
    }
  }
  console.log('MINIMAX_SMOKE_PASS', JSON.stringify({ root, nativeId }));
}, 260_000);
