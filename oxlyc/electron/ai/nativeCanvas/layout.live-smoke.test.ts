import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { expect, it, vi } from 'vitest';
import { createMcpProtocol } from '../../capabilityCore/mcpProtocol';
import { readCanvas, type CanvasSnapshot } from '../../capabilityCore/canvasGraph';
import { editProjectCanvas } from '../../capabilityCore/canvasEditing';
import type { ProjectGateway } from '../../capabilityCore/gateway';
import type { CanvasMcpClient, CanvasMcpResult, CanvasMcpTool } from './mcpClient';
import { runWorkBuddyCanvasTurn } from './workbuddyRuntime';
import { nativeCanvasSessionStore } from './sessionStore';

vi.mock('../workbuddyAgent/service', () => ({ resolveConfiguredWorkBuddyEntry: () => null }));

type OverviewNode = ReturnType<typeof readCanvas>['nodes'][number];
type ToolAudit = { name: string; atMs: number; elapsedMs?: number; args: Record<string, unknown>; error?: string;
  nodeIds?: string[]; nextOffset?: number | null; operations?: string[]; changedPositions?: number };
const allowedMethods = ['canvas.read', 'canvas.edit'];

/** The optional source is a copied overview only. Reconstructed group names and text tails
 * are synthetic; this fixture is not a replay of the user's complete project or history. */
function isolatedSnapshot(source?: string): CanvasSnapshot {
  const rows: OverviewNode[] = source ? JSON.parse(fs.readFileSync(source, 'utf8')).nodes
    : Array.from({ length: 94 }, (_, i) => ({ id: `fixture-node-${i}`, kind: 'image', title: `素材 ${i}`,
      prompt: `隔离测试摘要 ${i}`, position: { x: i % 3 * 30, y: i % 5 * 20 }, size: { width: 340, height: 280 },
      status: 'idle', categoryId: i % 2 ? 'cast' : 'shots', groupId: '', locked: false, hasResult: false }));
  if (!Array.isArray(rows) || rows.length !== 94 || new Set(rows.map(node => node.id)).size !== 94) throw new Error('Expected 94 unique overview nodes');
  const nodes = rows.map((node, i) => ({
    id: node.id, kind: node.kind, title: node.title, prompt: `${node.prompt || ''}\nISOLATED_ORIGINAL_${i}`,
    position: { ...node.position }, ...(node.size ? { size: { ...node.size } } : {}),
    status: node.status, categoryId: node.categoryId || 'shots', ...(node.groupId ? { groupId: node.groupId } : {}), locked: !!node.locked,
  }));
  const groups = [...new Set(rows.map(node => node.groupId).filter(Boolean))].map((id, i) => {
    const members = nodes.filter(node => node.groupId === id);
    if (new Set(members.map(node => node.categoryId)).size !== 1) throw new Error('Sample group spans categories; do not invent group repairs');
    return { id, name: `隔离原分组 ${i + 1}`, categoryId: members[0].categoryId, nodeIds: members.map(node => node.id), createdAt: 1, updatedAt: 1 };
  });
  return { capabilityCanvasId: 'isolated-layout', nodes, groups, edges: [] };
}

function fixtureClient(initial: CanvasSnapshot) {
  let document = structuredClone(initial), sequence = 0;
  const calls: ToolAudit[] = [], anchorChecks: boolean[] = [];
  const started = performance.now();
  const gateway: ProjectGateway = {
    readDoc: async () => structuredClone(document),
    apply: async (next, expected) => {
      if (JSON.stringify(expected) !== JSON.stringify(document)) throw new Error('Isolated canvas changed since read');
      document = structuredClone(next);
    },
    confirmSpend: async () => null,
    confirmPlan: async () => true,
  };
  const request = (method: string, params?: Record<string, unknown>): Promise<Record<string, unknown>> => new Promise((resolve, reject) => {
    const protocol = createMcpProtocol({ nativeCanvasOverview: true, allowedMethods, isAppOpen: () => true,
      send: value => {
        const frame = value as { error?: { message: string }; result?: Record<string, unknown> };
        if (frame.error) reject(new Error(frame.error.message)); else resolve(frame.result!);
      },
      invoke: async (name, args) => {
        if (args.projectId !== 'isolated-layout-smoke') throw new Error('Only the isolated project is available');
        if (name === 'canvas.read') return readCanvas(await gateway.readDoc());
        if (name !== 'canvas.edit') throw new Error('Only real in-memory canvas read/edit is available; media and other projects are unreachable');
        const result = await editProjectCanvas(gateway, args.operations);
        const operations = args.operations as Array<Record<string, unknown>>;
        for (const [index, op] of operations.entries()) {
          if (op.type !== 'layout' || !op.position) continue;
          const firstId = (op.nodeIds as string[])[0];
          if (operations.slice(index + 1).some(later => (later.type === 'layout' && (later.nodeIds as string[]).includes(firstId))
            || (later.type === 'update' && later.nodeId === firstId && later.position))) continue;
          const first = document.nodes.find(node => node.id === firstId), origin = op.position as { x: number; y: number };
          anchorChecks.push(first?.position.x === origin.x && first?.position.y === origin.y);
        }
        return result;
      } });
    protocol.handleIncoming({ jsonrpc: '2.0', id: ++sequence, method, params });
  });
  const client: CanvasMcpClient = {
    listTools: async () => {
      const result = await request('tools/list');
      return (result.tools as CanvasMcpTool[]).map(tool => ({ ...tool, inputSchema: { ...tool.inputSchema,
        properties: Object.fromEntries(Object.entries(tool.inputSchema.properties as Record<string, unknown>).filter(([key]) => key !== 'projectId')),
        required: (tool.inputSchema.required as string[]).filter(key => key !== 'projectId'),
      } }));
    },
    callTool: async (name, raw) => {
      const args = (raw || {}) as Record<string, unknown>;
      if (args.projectId !== undefined && args.projectId !== 'isolated-layout-smoke') throw new Error('Cannot leave isolated project');
      const before = structuredClone(document), start = performance.now();
      const audit: ToolAudit = { name, args, atMs: Math.round(start - started) }; calls.push(audit);
      const result = await request('tools/call', { name, arguments: { ...args, projectId: 'isolated-layout-smoke' } }) as CanvasMcpResult;
      audit.elapsedMs = Math.round(performance.now() - start);
      if (result.isError) audit.error = result.content?.find(block => block.type === 'text')?.text;
      else if (name === 'oxlyc_read_canvas') {
        const view = JSON.parse(result.content![0].text!);
        audit.nodeIds = view.nodes?.map((node: { id: string }) => node.id); audit.nextOffset = view.nextOffset;
      } else if (name === 'oxlyc_edit_canvas') {
        audit.operations = (args.operations as Array<{ type: string }>).map(op => op.type);
        audit.changedPositions = document.nodes.filter(node => JSON.stringify(node.position) !== JSON.stringify(before.nodes.find(item => item.id === node.id)?.position)).length;
      }
      return result;
    },
  };
  return { client, calls, anchorChecks, snapshot: () => structuredClone(document) };
}

it('exercises the isolated production projection and atomic edit gateway without a model', async () => {
  const initial = isolatedSnapshot(process.env.OXLYC_NATIVE_LAYOUT_SAMPLE), fixture = fixtureClient(initial);
  expect((await fixture.client.listTools()).map(tool => tool.name)).toEqual(['oxlyc_read_canvas', 'oxlyc_edit_canvas']);
  await fixture.client.callTool('oxlyc_read_canvas', {});
  expect(fixture.calls[0].nodeIds).toHaveLength(94); expect(fixture.calls[0].nextOffset).toBeNull();
  const nodeIds = initial.nodes.filter(node => node.categoryId === 'cast').map(node => node.id);
  const result = await fixture.client.callTool('oxlyc_edit_canvas', { operations: [
    { type: 'layout', nodeIds, columns: 6, gap: 80, position: { x: 800, y: 600 } },
    { type: 'group', nodeIds, name: '隔离人物组' },
  ] });
  expect(result.isError).not.toBe(true); expect(fixture.anchorChecks).toEqual([true]);
  expect(fixture.snapshot().groups?.find(group => group.name === '隔离人物组')?.categoryId).toBe('cast');
  const beforeFailure = fixture.snapshot();
  const rejected = await fixture.client.callTool('oxlyc_edit_canvas', { operations: [
    { type: 'layout', nodeIds, position: { x: 999, y: 999 } },
    { type: 'group', nodeIds: ['cast', 'shots'].map(category => initial.nodes.find(node => node.categoryId === category)!.id) },
  ] });
  expect(rejected.isError).toBe(true); expect(fixture.snapshot()).toEqual(beforeFailure);
  expect((await fixture.client.callTool('oxlyc_read_canvas', {})).isError).not.toBe(true);
});

/** Explicit opt-in: uses the installed official CLI/account. No production project or media
 * dispatch is reachable. The default test run below only exercises the local gateway above. */
it.skipIf(process.env.OXLYC_NATIVE_LAYOUT_SMOKE !== '1')('real WorkBuddy organizes 94 isolated nodes through production read/edit', async () => {
  const source = process.env.OXLYC_NATIVE_LAYOUT_SAMPLE;
  if (!source || !path.isAbsolute(source)) throw new Error('Set OXLYC_NATIVE_LAYOUT_SAMPLE to the sanitized 94-node overview file');
  const projectRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'oxlyc-native-layout-smoke-'));
  const initial = isolatedSnapshot(source), fixture = fixtureClient(initial);
  const statuses: Array<{ atMs: number; label: string }> = [];
  const started = performance.now(); let firstTextMs: number | undefined, approvals = 0, failure: string | undefined;
  let text = '';
  const input = { projectRoot, projectId: 'isolated-layout-smoke', canvasId: 'isolated-layout', threadId: 'fresh-layout-chat', agent: 'workbuddy' as const,
    message: '画布太乱了，整理一下', model: 'deepseek-v4.1-flash', reasoningEffort: 'low', selectedNodeIds: [], skills: [], signal: new AbortController().signal,
    onApproval: async () => { approvals++; return false; },
    onEvent: (event: { type: string; label?: string }) => {
      if (event.type === 'content-delta') firstTextMs ??= Math.round(performance.now() - started);
      if (event.type === 'runtime-status') {
        statuses.push({ atMs: Math.round(performance.now() - started), label: event.label || '' });
        console.log('LAYOUT_SMOKE_PHASE', statuses.at(-1));
      }
    } };
  console.log('LAYOUT_SMOKE_START', JSON.stringify({ projectRoot, projectId: input.projectId, canvasId: input.canvasId,
    threadId: input.threadId, model: input.model, effort: input.reasoningEffort, startedAt: new Date().toISOString() }));
  try {
    const result = await runWorkBuddyCanvasTurn(input, {
      resolveEntry: () => ({ hostExe: path.join(process.env.LOCALAPPDATA!, 'codebuddy', 'bin', 'codebuddy.exe'), installDir: '' }),
      createMcpClient: () => fixture.client, timeoutMs: 180_000,
    });
    text = result.text;
  } catch (error) { failure = error instanceof Error ? error.message : String(error); }
  const after = fixture.snapshot(), firstEdit = fixture.calls.findIndex(call => call.name === 'oxlyc_edit_canvas');
  const initialReads = fixture.calls.slice(0, firstEdit < 0 ? undefined : firstEdit).filter(call => call.name === 'oxlyc_read_canvas');
  const summary = { projectRoot, model: input.model, effort: input.reasoningEffort, message: input.message, elapsedMs: Math.round(performance.now() - started), firstTextMs,
    fixtureNote: '94 overview nodes; synthetic text tails and group labels; edges absent; isolated fresh chat, not a same-condition A/B',
    nativeThreadId: nativeCanvasSessionStore(input).read()?.nativeThreadId, failure, approvals, statuses, calls: fixture.calls,
    initialOverviewReads: initialReads.length, initialNodeCount: new Set(initialReads.flatMap(call => call.nodeIds || [])).size,
    toolErrors: fixture.calls.filter(call => call.error).length, positionAnchorChecks: fixture.anchorChecks,
    changedPositions: after.nodes.filter((node, i) => JSON.stringify(node.position) !== JSON.stringify(initial.nodes[i]?.position)).length,
    finalGroups: after.groups?.map(group => ({ id: group.id, categoryId: group.categoryId, nodeCount: group.nodeIds.length })) };
  fs.writeFileSync(path.join(projectRoot, 'summary.json'), JSON.stringify(summary, null, 2));
  fs.writeFileSync(path.join(projectRoot, 'reply.txt'), text);
  fs.writeFileSync(path.join(projectRoot, 'canvas-before.json'), JSON.stringify(initial));
  fs.writeFileSync(path.join(projectRoot, 'canvas-after.json'), JSON.stringify(after));
  console.log('LAYOUT_SMOKE_RESULT', JSON.stringify({ projectRoot, elapsedMs: summary.elapsedMs, firstTextMs, initialOverviewReads: summary.initialOverviewReads,
    initialNodeCount: summary.initialNodeCount, toolErrors: summary.toolErrors, changedPositions: summary.changedPositions, positionAnchorChecks: summary.positionAnchorChecks, failure }));
  expect(failure).toBeUndefined(); expect(text.trim()).not.toBe(''); expect(approvals).toBe(0);
  expect(summary.initialOverviewReads).toBeLessThanOrEqual(3); expect(summary.initialNodeCount).toBe(94);
  expect(summary.toolErrors).toBe(0); expect(summary.changedPositions).toBeGreaterThan(0);
  expect(fixture.anchorChecks.length).toBeGreaterThan(0); expect(fixture.anchorChecks.every(Boolean)).toBe(true);
  expect(after.nodes.map(node => node.id)).toEqual(initial.nodes.map(node => node.id));
  expect(after.nodes.map(node => node.prompt)).toEqual(initial.nodes.map(node => node.prompt));
  expect(after.edges).toEqual(initial.edges);
  for (const group of after.groups || []) {
    const members = group.nodeIds.map(id => after.nodes.find(node => node.id === id));
    expect(members.every(node => node?.groupId === group.id && (node.categoryId || 'shots') === group.categoryId)).toBe(true);
  }
}, 240_000);

/** Separate opt-in, so checking a cold resume never reruns the layout request. */
it.skipIf(process.env.OXLYC_NATIVE_LAYOUT_RESUME !== '1')('cold resumes the completed layout chat at high effort without tools', async () => {
  const projectRoot = process.env.OXLYC_NATIVE_LAYOUT_RESUME_ROOT;
  if (!projectRoot || !path.isAbsolute(projectRoot)) throw new Error('Set OXLYC_NATIVE_LAYOUT_RESUME_ROOT to the prior isolated smoke directory');
  const previous = JSON.parse(fs.readFileSync(path.join(projectRoot, 'summary.json'), 'utf8'));
  if (previous.failure || !previous.nativeThreadId || previous.initialNodeCount !== 94) throw new Error('A successful isolated low-effort layout result is required');
  const initial: CanvasSnapshot = JSON.parse(fs.readFileSync(path.join(projectRoot, 'canvas-after.json'), 'utf8'));
  const fixture = fixtureClient(initial), statuses: Array<{ atMs: number; label: string }> = [];
  const started = performance.now(); let approvals = 0;
  const input = { projectRoot, projectId: 'isolated-layout-smoke', canvasId: 'isolated-layout', threadId: 'fresh-layout-chat', agent: 'workbuddy' as const,
    message: '只回复 OK，不调用任何工具。', model: 'deepseek-v4.1-flash', reasoningEffort: 'high', selectedNodeIds: [], skills: [], signal: new AbortController().signal,
    onApproval: async () => { approvals++; return false; },
    onEvent: (event: { type: string; label?: string }) => {
      if (event.type === 'runtime-status') statuses.push({ atMs: Math.round(performance.now() - started), label: event.label || '' });
    } };
  const nativeThreadIdBefore = nativeCanvasSessionStore(input).read()?.nativeThreadId;
  expect(nativeThreadIdBefore).toBe(previous.nativeThreadId);
  let text = '', failure: string | undefined;
  try {
    const result = await runWorkBuddyCanvasTurn(input, {
      resolveEntry: () => ({ hostExe: path.join(process.env.LOCALAPPDATA!, 'codebuddy', 'bin', 'codebuddy.exe'), installDir: '' }),
      createMcpClient: () => fixture.client, timeoutMs: 120_000,
    });
    text = result.text;
  } catch (error) { failure = error instanceof Error ? error.message : String(error); }
  const summary = { projectRoot, model: input.model, effort: input.reasoningEffort, elapsedMs: Math.round(performance.now() - started), text,
    nativeThreadIdBefore, nativeThreadIdAfter: nativeCanvasSessionStore(input).read()?.nativeThreadId, failure, approvals, statuses, calls: fixture.calls };
  fs.writeFileSync(path.join(projectRoot, 'resume-high.json'), JSON.stringify(summary, null, 2));
  console.log('LAYOUT_RESUME_HIGH_RESULT', JSON.stringify(summary));
  expect(failure).toBeUndefined(); expect(summary.nativeThreadIdAfter).toBe(nativeThreadIdBefore);
  expect(text.trim()).toMatch(/^OK[.!！。]?$/i); expect(approvals).toBe(0); expect(fixture.calls).toEqual([]);
  expect(fixture.snapshot()).toEqual(initial);
}, 150_000);
