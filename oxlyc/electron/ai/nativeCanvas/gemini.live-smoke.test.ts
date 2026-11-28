import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { expect, it } from 'vitest';
import { createMcpProtocol } from '../../capabilityCore/mcpProtocol';
import { readCanvas, type CanvasSnapshot } from '../../capabilityCore/canvasGraph';
import { editProjectCanvas } from '../../capabilityCore/canvasEditing';
import type { ProjectGateway } from '../../capabilityCore/gateway';
import type { CanvasMcpClient, CanvasMcpResult, CanvasMcpTool } from './mcpClient';
import { runGeminiCanvasTurn } from './geminiRuntime';
import { nativeCanvasSessionStore } from './sessionStore';
import type { NativeCanvasTurnInput } from './runtime';

/** Explicit real-account opt-in. Actual production read/edit operates only on an in-memory fixture.
 * No user project, media dispatch, account modification, or shell action is available here. */
it.skipIf(process.env.OXLYC_NATIVE_GEMINI_SMOKE !== '1')('real Antigravity Gemini uses canvas tools, current Skill references and cold session restore', async () => {
  const projectRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'oxlyc-gemini-canvas-smoke-'));
  let document: CanvasSnapshot = { capabilityCanvasId: 'fixture', nodes: [{ id: 'fixture-node', kind: 'image',
    title: '隔离原节点', prompt: 'UNCHANGED_PROMPT_SENTINEL', position: { x: 10, y: 20 }, status: 'idle', categoryId: 'shots' }], edges: [], groups: [] };
  const gateway: ProjectGateway = { readDoc: async () => structuredClone(document), apply: async (next, expected) => {
    if (JSON.stringify(expected) !== JSON.stringify(document)) throw new Error('Fixture changed'); document = structuredClone(next);
  }, confirmSpend: async () => null, confirmPlan: async () => true };
  let id = 0;
  const calls: Array<{ turn: number; name: string; args: unknown; error?: boolean; atMs: number }> = [];
  let turn = 1; const started = performance.now();
  const request = (method: string, params?: Record<string, unknown>): Promise<Record<string, unknown>> => new Promise((resolve, reject) => {
    createMcpProtocol({ nativeCanvasOverview: true, allowedMethods: ['canvas.read', 'canvas.edit'], isAppOpen: () => true,
      send: raw => { const frame = raw as { result: Record<string, unknown>; error?: { message: string } }; if (frame.error) reject(new Error(frame.error.message)); else resolve(frame.result); },
      invoke: async (name, args) => {
        if (args.projectId !== 'gemini-isolated') throw new Error('Only isolated fixture available');
        if (name === 'canvas.read') return readCanvas(await gateway.readDoc());
        if (name === 'canvas.edit') return editProjectCanvas(gateway, args.operations);
        throw new Error('Only canvas read/edit available; no media dispatch');
      },
    }).handleIncoming({ jsonrpc: '2.0', id: ++id, method, params });
  });
  const client: CanvasMcpClient = {
    listTools: async () => ((await request('tools/list')).tools as CanvasMcpTool[]).map(tool => ({ ...tool, inputSchema: { ...tool.inputSchema,
      properties: Object.fromEntries(Object.entries(tool.inputSchema.properties as Record<string, unknown>).filter(([key]) => key !== 'projectId')),
      required: (tool.inputSchema.required as string[]).filter(key => key !== 'projectId') } })),
    callTool: async (name, args) => {
      const value = args as Record<string, unknown>;
      if (value?.projectId !== undefined && value.projectId !== 'gemini-isolated') throw new Error('Cross-project access denied');
      const result = await request('tools/call', { name, arguments: { ...value, projectId: 'gemini-isolated' } }) as CanvasMcpResult;
      calls.push({ turn, name, args, error: result.isError, atMs: Math.round(performance.now() - started) });
      return result;
    },
  };
  const skillRoot = path.join(projectRoot, 'fixture-skill'); fs.mkdirSync(path.join(skillRoot, 'references'), { recursive: true });
  fs.writeFileSync(path.join(skillRoot, 'SKILL.md'), '---\nname: Gemini fixture\ndescription: Isolated validation\n---\nFor this turn read references/check.md and include its exact marker plus GEMINI_SKILL_OK in the final answer. Never run scripts or commands.');
  fs.writeFileSync(path.join(skillRoot, 'references/check.md'), 'GEMINI_REFERENCE_8427');
  const reports: Array<Record<string, unknown>> = [], approvals: Array<{ turn: number; allowed: boolean; description: string }> = [];
  const input: NativeCanvasTurnInput = { agent: 'gemini', projectRoot, projectId: 'gemini-isolated', canvasId: 'fixture', threadId: 'native-chat',
    model: 'gemini-3.8-flash', reasoningEffort: 'low', message: '只操作这张隔离测试画布：先读取，将fixture-node的标题改为“Gemini 已验证”，保留其他字段，再读回确认。按本条Skill读取reference，最后回复节点名和reference标记。不要生成媒体，不要执行命令。',
    skills: [{ id: 'fixture-skill', name: 'Gemini fixture', path: path.join(skillRoot, 'SKILL.md') }], selectedNodeIds: [], signal: new AbortController().signal,
    onApproval: async approval => {
      const allowed = /oxlyc_read_canvas|oxlyc_edit_canvas/.test(approval.description)
        || approval.kind === 'file' && /check\.md|SKILL\.md/.test(approval.description) && !/write|edit|delete/i.test(approval.description);
      approvals.push({ turn, allowed, description: approval.description }); return allowed;
    }, onEvent: event => { if (event.type === 'runtime-status') console.log('GEMINI_PHASE', turn, event.label); },
  };
  let failure: string | undefined, nativeId: string | undefined;
  try {
    const firstStarted = performance.now();
    const first = await runGeminiCanvasTurn(input, { createMcpClient: () => client, timeoutMs: 120_000 });
    nativeId = nativeCanvasSessionStore(input).read()?.nativeThreadId;
    reports.push({ turn, text: first.text, elapsedMs: Math.round(performance.now() - firstStarted), nativeId });
    expect(first.text).toContain('GEMINI_SKILL_OK'); expect(first.text).toContain('GEMINI_REFERENCE_8427');
    expect(document.nodes[0].title).toBe('Gemini 已验证'); expect(document.nodes[0].prompt).toBe('UNCHANGED_PROMPT_SENTINEL');
    expect(calls.some(call => call.name === 'oxlyc_edit_canvas')).toBe(true);
    expect(calls.filter(call => call.name === 'oxlyc_read_canvas').length).toBeGreaterThanOrEqual(2);
    const before = structuredClone(document); turn = 2;
    const secondStarted = performance.now();
    const second = await runGeminiCanvasTurn({ ...input, skills: [], message: '只读当前画布并告诉我fixture-node的标题。说明本条是否选中了Skill。不要修改画布、生成媒体或执行命令。' }, { createMcpClient: () => client, timeoutMs: 120_000 });
    reports.push({ turn, text: second.text, elapsedMs: Math.round(performance.now() - secondStarted), nativeId: nativeCanvasSessionStore(input).read()?.nativeThreadId });
    expect(nativeCanvasSessionStore(input).read()?.nativeThreadId).toBe(nativeId);
    expect(second.text).toContain('Gemini 已验证'); expect(document).toEqual(before);
    expect(calls.filter(call => call.turn === 2).every(call => call.name === 'oxlyc_read_canvas')).toBe(true);
    expect(calls.some(call => call.error)).toBe(false);
  } catch (error) { failure = error instanceof Error ? error.message : String(error); }
  const summary = { projectRoot, nativeId, model: input.model, effort: input.reasoningEffort,
    elapsedMs: Math.round(performance.now() - started), failure, reports, calls, approvals, document };
  fs.writeFileSync(path.join(projectRoot, 'result.json'), JSON.stringify(summary, null, 2));
  console.log('GEMINI_SMOKE_RESULT', JSON.stringify({ projectRoot, nativeId, elapsedMs: summary.elapsedMs, calls: calls.map(call => ({ turn: call.turn, name: call.name, error: call.error })), failure }));
  expect(failure).toBeUndefined();
}, 280_000);
