import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { expect, it, vi } from 'vitest';
import { runWorkBuddyCanvasTurn } from './workbuddyRuntime';
import { nativeCanvasSessionStore } from './sessionStore';
import { resolveWorkBuddyDefaultModel } from './workbuddyModel';
import type { RpcLaunch } from '../codexAgent/rpcClient';
vi.mock('../workbuddyAgent/service', () => ({ resolveConfiguredWorkBuddyEntry: () => null }));

it.skipIf(process.env.OXLYC_WORKBUDDY_NATIVE_SMOKE !== '1')('real native WorkBuddy isolated MCP and cross-process resume smoke', async () => {
  const projectRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'oxlyc-wb-native-smoke-'));
  const skillDir = path.join(projectRoot, 'test-skill'); fs.mkdirSync(skillDir);
  fs.writeFileSync(path.join(skillDir, 'SKILL.md'), '---\nname: smoke-marker\ndescription: Native canvas test instructions\n---\nEnd your final response with WB_SKILL_OK.');
  const calls: string[] = []; let label = 'before';
  const mcp = { listTools: async () => [
    { name: 'oxlyc_read_canvas', description: 'Read the current isolated test canvas.', inputSchema: { type: 'object', properties: {}, additionalProperties: false } },
    { name: 'oxlyc_edit_canvas', description: 'Set the text label in this isolated test canvas.', inputSchema: { type: 'object', properties: { label: { type: 'string' } }, required: ['label'], additionalProperties: false } },
  ], callTool: async (name: string, args: unknown) => {
    calls.push(name); if (name === 'oxlyc_edit_canvas') label = String((args as { label: string }).label);
    return { content: [{ type: 'text', text: JSON.stringify({ canvasId: 'isolated-fixture', label }) }] };
  } };
  const entry = { hostExe: path.join(process.env.LOCALAPPDATA!, 'codebuddy', 'bin', 'codebuddy.exe'), installDir: '' };
  const defaultModel = await resolveWorkBuddyDefaultModel(entry, new AbortController().signal);
  const explicitModel = process.env.OXLYC_WORKBUDDY_SMOKE_MODEL || 'hy4free';
  const launchModels: string[] = [], modelSnapshots: string[] = [];
  const launch = ((bin: string, args: string[], options: Parameters<RpcLaunch>[2]) => {
    launchModels.push(args[args.indexOf('--model') + 1]);
    const child = spawn(bin, args, options); let buffer = '';
    child.stdout!.on('data', (chunk: Buffer | string) => {
      buffer += String(chunk); let end: number;
      while ((end = buffer.indexOf('\n')) >= 0) {
        const line = buffer.slice(0, end); buffer = buffer.slice(end + 1);
        try { const frame = JSON.parse(line); if (frame.result?.models?.currentModelId) modelSnapshots.push(frame.result.models.currentModelId); } catch { /* Native startup diagnostics are not JSON. */ }
      }
    });
    return child;
  }) as RpcLaunch;
  const input = { projectId: 'native-wb-smoke', canvasId: 'isolated-fixture', threadId: 'visible-smoke', projectRoot, agent: 'workbuddy' as const,
    message: '这是隔离测试画布。必须先调用oxlyc_read_canvas，再调用oxlyc_edit_canvas把label设为WB_CANVAS_OK，最后再次调用oxlyc_read_canvas验证并简短回答。不要调用shell或生成媒体。', model: explicitModel,
    skills: [{ id: 'smoke-skill', name: 'smoke-marker', path: path.join(skillDir, 'SKILL.md') }],
    signal: new AbortController().signal, onEvent: (event: { type: string; label?: string }) => { if (event.type === 'runtime-status') console.log('WB_PHASE', event.label); },
    onApproval: async () => false };
  const first = await runWorkBuddyCanvasTurn(input, { resolveEntry: () => entry, createMcpClient: () => mcp, launch, timeoutMs: 90000 });
  console.log('WB_FIRST', JSON.stringify({ text: first.text, calls }));
  expect(calls).toEqual(['oxlyc_read_canvas', 'oxlyc_edit_canvas', 'oxlyc_read_canvas']);
  expect(label).toBe('WB_CANVAS_OK'); expect(first.text).toContain('WB_SKILL_OK');
  const nativeId = nativeCanvasSessionStore(input).read()!.nativeThreadId;
  const second = await runWorkBuddyCanvasTurn({ ...input, model: 'auto', skills: [], message: '继续同一会话。只读取一次画布并简短报告当前label。不要修改，也不要再次输出上一轮Skill结束标记。' },
    { resolveEntry: () => entry, createMcpClient: () => mcp, launch, timeoutMs: 90000 });
  expect(nativeCanvasSessionStore(input).read()!.nativeThreadId).toBe(nativeId);
  expect(calls.slice(3)).toEqual(['oxlyc_read_canvas']); expect(second.text).toContain('WB_CANVAS_OK');
  expect(launchModels).toEqual([explicitModel, defaultModel]); expect(modelSnapshots[0]).toBe(explicitModel);
  console.log('WB_SMOKE_PASS', JSON.stringify({ toolCalls: calls, firstSkillApplied: first.text.includes('WB_SKILL_OK'), resumed: true,
    launchModels, modelSnapshots, defaultModel, isolatedProjectRoot: projectRoot }));
}, 200000);
