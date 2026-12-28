import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { expect, it } from 'vitest';
import { createQoderCanvasModelInventory } from './qoderModelInventory';
import { resolveConfiguredQoderEntry } from '../qoderAgent/service';
import { openQoderSession } from '../qoderAgent/sdkSession';
import type { QoderQueryFactory } from '../qoderAgent/workerLaunch';
import { runQoderCanvasTurn } from './qoderRuntime';
import { nativeCanvasSessionStore } from './sessionStore';
import { createMcpProtocol } from '../../capabilityCore/mcpProtocol';
import { CANVAS_ASSISTANT_METHODS } from '../../shared/canvasAssistant';
import type { CanvasMcpTool } from './mcpClient';
import { buildQoderSdkOptions } from '../qoderAgent/workerLaunch';
import { stopNativeCanvasProcess } from './processStop';
import type { ChildProcessWithoutNullStreams } from 'node:child_process';

it.skipIf(process.env.OXLYC_NATIVE_QODER_METADATA !== '1')('reads installed Qoder public capabilities without inference', async () => {
  const entry = resolveConfiguredQoderEntry(); expect(entry).toBeTruthy();
  const result = await createQoderCanvasModelInventory()(true); expect(result.loggedIn, result.message).toBe(true);
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'oxlyc-qoder-metadata-'));
  fs.writeFileSync(path.join(root, 'metadata.json'), JSON.stringify({ entry, ...result }, null, 2));
  console.log('QODER_METADATA', JSON.stringify({ root, ...result }));
}, 45_000);

it.skipIf(process.env.OXLYC_NATIVE_QODER_SMOKE !== '1')('uses only scoped canvas MCP tools, selected Skill references, then cold resumes a changed model/effort', async () => {
  const projectRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'oxlyc-qoder-native-smoke-'));
  const source = path.join(projectRoot, 'fixture-skill'); fs.mkdirSync(source); fs.mkdirSync(path.join(source, 'references'));
  const secret = `QODER_SKILL_${Date.now().toString(36)}`;
  fs.writeFileSync(path.join(source, 'SKILL.md'), '---\nname: isolated-qoder-skill\ndescription: Isolated runtime validation\n---\nRead references/marker.txt using Read. End this turn final answer with the exact marker in that file.');
  fs.writeFileSync(path.join(source, 'references', 'marker.txt'), secret);
  const protocol = createMcpProtocol({ allowedMethods: CANVAS_ASSISTANT_METHODS, send: () => {}, isAppOpen: () => true,
    invoke: async () => { throw new Error('Production invocation is forbidden in this fixture'); } });
  const list = await new Promise<{ result: { tools: CanvasMcpTool[] } }>(resolve => {
    protocol.collectResponse(frame => resolve(frame as { result: { tools: CanvasMcpTool[] } }));
    protocol.handleIncoming({ jsonrpc: '2.0', id: 1, method: 'tools/list' });
  });
  const tools = list.result.tools.map(tool => ({ ...tool, inputSchema: { ...tool.inputSchema,
    properties: Object.fromEntries(Object.entries(tool.inputSchema.properties || {}).filter(([key]) => key !== 'projectId')),
    ...(Array.isArray(tool.inputSchema.required) ? { required: tool.inputSchema.required.filter(key => key !== 'projectId') } : {}) } }));
  expect(tools).toHaveLength(12);
  const calls: Array<{ name: string; args: unknown }> = [], frames: unknown[] = [], policies: unknown[] = [], approvals: unknown[] = [];
  let position = { x: 0, y: 0 };
  const mcp = { listTools: async () => tools, callTool: async (name: string, args: unknown) => {
    calls.push({ name, args });
    if (name === 'oxlyc_edit_canvas') {
      const operations = (args as { operations: Array<{ type: string; position?: { x: number; y: number }; nodeIds?: string[]; nodeId?: string }> }).operations;
      expect(operations.length).toBeGreaterThan(0);
      for (const op of operations) { expect(op.position).toBeDefined(); position = op.position!; }
    } else if (name !== 'oxlyc_read_canvas') throw new Error(`Fixture rejects ${name}; media generation is never submitted`);
    return { content: [{ type: 'text', text: JSON.stringify({ canvasId: 'fixture-canvas', nodeCount: 1, nodes: [{ id: 'fixture-node', type: 'text', title: 'Fixture', position }], nextOffset: null }) }] };
  } };
  const createQuery: QoderQueryFactory = value => {
    const options = value.options!, resolveModel = options.resolveModel!;
    const opened = openQoderSession(resolveConfiguredQoderEntry()!, { ...value, options: { ...options, resolveModel: async context => {
      const selected = await resolveModel(context); policies.push({ purpose: context.purpose, selected }); return selected;
    } } });
    const iterator = (async function* () {
      for await (const frame of (await opened).session) {
        if (frame.type === 'system' && frame.subtype === 'init') frames.push({ version: frame.qodercli_version,
          sessionId: frame.session_id, tools: frame.tools, mcpServers: frame.mcp_servers, skills: frame.skills, plugins: frame.plugins });
        yield frame;
      }
    })();
    return Object.assign(iterator, { initializationResult: async () => (await opened).session.initializationResult(), close: async () => (await opened).close() }) as ReturnType<QoderQueryFactory>;
  };
  const input = { agent: 'qoder' as const, projectRoot, projectId: 'isolated-qoder', canvasId: 'fixture-canvas', threadId: 'native-chat',
    model: 'qfmodel', reasoningEffort: 'low', message: '这是隔离测试。先读取画布，然后把fixture-node移动到坐标(300,200)，再读取验证。遵循所选Skill引用文件指令。不要生成媒体、不要调用shell。',
    skills: [{ id: 'fixture-skill', name: 'isolated-qoder-skill', path: path.join(source, 'SKILL.md') }], signal: new AbortController().signal,
    onEvent: (event: { type: string; label?: string }) => { if (event.type === 'runtime-status') console.log('QODER_PHASE', event.label); },
    onApproval: async (request: unknown) => { approvals.push(request); return false; } };
  const started = performance.now();
  const cancellation = new AbortController(); input.signal = cancellation.signal;
  const overallTimeout = setTimeout(() => cancellation.abort(new Error('隔离验证达到总时限')), 240_000);
  const deps = { createQuery, createMcpClient: () => mcp, timeoutMs: 120_000 };
  try {
    const first = await runQoderCanvasTurn(input, deps), firstMs = Math.round(performance.now() - started);
    expect(position).toEqual({ x: 300, y: 200 }); expect(first.text).toContain(secret);
    expect(calls.map(call => call.name)).toEqual(['oxlyc_read_canvas', 'oxlyc_edit_canvas', 'oxlyc_read_canvas']);
    const nativeId = nativeCanvasSessionStore(input).read()!.nativeThreadId;
    const resumedAt = performance.now();
    const second = await runQoderCanvasTurn({ ...input, model: 'dfmodel', reasoningEffort: 'high', skills: [],
      message: '继续这段对话。只读取一次画布，告诉我节点当前坐标。本轮没有选择Skill，不重复上一轮的结尾标记，不修改画布。' }, deps);
    expect(nativeCanvasSessionStore(input).read()!.nativeThreadId).toBe(nativeId);
    expect(calls.slice(3).map(call => call.name)).toEqual(['oxlyc_read_canvas']); expect(second.text).not.toContain(secret);
    expect(approvals).toEqual([]);
    const report = { projectRoot, nativeId, firstMs, resumedMs: Math.round(performance.now() - resumedAt), calls, frames, policies,
      firstText: first.text, resumedText: second.text, approvals: approvals.length };
    fs.writeFileSync(path.join(projectRoot, 'summary.json'), JSON.stringify(report, null, 2));
    console.log('QODER_NATIVE_PASS', JSON.stringify({ projectRoot, nativeId, firstMs, resumedMs: report.resumedMs, calls: calls.length }));
  } catch (error) {
    fs.writeFileSync(path.join(projectRoot, 'failure.json'), JSON.stringify({ message: String(error), calls, frames, policies, approvals }, null, 2));
    throw error;
  } finally { clearTimeout(overallTimeout); cancellation.abort(); }
}, 300_000);

/** One authorized text-only diagnostic; bypasses the canvas/MCP/Skill adapter entirely. */
it.skipIf(process.env.OXLYC_NATIVE_QODER_OFFICIAL_CONTROL !== '1')('checks the same official Qoder route without canvas tools', async () => {
  const entry = resolveConfiguredQoderEntry(); expect(entry).toBeTruthy();
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'oxlyc-qoder-official-control-'));
  const controller = new AbortController(), children: ChildProcessWithoutNullStreams[] = [], closed: Promise<void>[] = [];
  const phases: unknown[] = [], started = performance.now();
  let output = '', failure: string | undefined;
  const timeout = setTimeout(() => controller.abort(new Error('Official text control exceeded 60 seconds')), 60_000);
  const opened = await openQoderSession(entry!, { prompt: '只回复 OK。', options: { ...buildQoderSdkOptions(entry!, { prompt: '', model: 'qfmodel', reasoningEffort: 'low' }, controller,
    child => { children.push(child as ChildProcessWithoutNullStreams); closed.push(new Promise(resolve => child.once('close', () => resolve()))); }),
    cwd: root, systemPrompt: 'Reply to the user directly. No tools are available.' } });
  try {
    for (;;) {
      const item = await Promise.race([opened.session.next(), new Promise<never>((_resolve, reject) => {
        if (controller.signal.aborted) reject(controller.signal.reason);
        else controller.signal.addEventListener('abort', () => reject(controller.signal.reason), { once: true });
      })]);
      if (item.done) break;
      const frame = item.value;
      if (frame.type === 'system') phases.push({ atMs: Math.round(performance.now() - started), subtype: frame.subtype });
      if (frame.type === 'result') {
        if (frame.subtype === 'success') output = frame.result;
        else failure = frame.errors?.join('\n') || frame.subtype;
        break;
      }
    }
  } catch (error) { failure = String(error); }
  finally {
    clearTimeout(timeout); controller.abort();
    await Promise.all(children.map(child => stopNativeCanvasProcess(child)));
    await opened.close();
    await Promise.all(closed);
    fs.writeFileSync(path.join(root, 'control.json'), JSON.stringify({ elapsedMs: Math.round(performance.now() - started), output, failure,
      allChildrenExited: children.every(child => child.exitCode !== null || child.signalCode !== null), phases }, null, 2));
  }
  console.log('QODER_OFFICIAL_CONTROL', root);
  expect(output.trim(), failure).toMatch(/^OK[.!。！]?$/i);
}, 90_000);

/** Last model-specific diagnostic: one read-only fixture turn, with a hard cancellation bound. */
it.skipIf(process.env.OXLYC_NATIVE_QODER_DFMODEL_READ !== '1')('checks dfmodel low on the isolated native read-only canvas path', async () => {
  const projectRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'oxlyc-qoder-readonly-'));
  const protocol = createMcpProtocol({ allowedMethods: CANVAS_ASSISTANT_METHODS, send: () => {}, isAppOpen: () => true,
    invoke: async () => { throw new Error('Production calls are forbidden'); } });
  const schema = await new Promise<{ result: { tools: CanvasMcpTool[] } }>(resolve => {
    protocol.collectResponse(frame => resolve(frame as { result: { tools: CanvasMcpTool[] } }));
    protocol.handleIncoming({ jsonrpc: '2.0', id: 1, method: 'tools/list' });
  });
  const tools = schema.result.tools.map(tool => ({ ...tool, inputSchema: { ...tool.inputSchema,
    properties: Object.fromEntries(Object.entries(tool.inputSchema.properties || {}).filter(([key]) => key !== 'projectId')),
    ...(Array.isArray(tool.inputSchema.required) ? { required: tool.inputSchema.required.filter(key => key !== 'projectId') } : {}) } }));
  expect(tools).toHaveLength(12);
  const calls: string[] = [], policies: unknown[] = [], init: unknown[] = [], processes: Array<{ pid?: number; closed: boolean }> = [];
  const controller = new AbortController(), started = performance.now();
  const timeout = setTimeout(() => controller.abort(new Error('dfmodel read-only validation exceeded 90 seconds')), 90_000);
  const createQuery: QoderQueryFactory = value => {
    const options = value.options!, originalPolicy = options.resolveModel!, originalSpawn = options.spawnQoderCLIProcess!;
    const opened = openQoderSession(resolveConfiguredQoderEntry()!, { ...value, options: { ...options,
      resolveModel: async context => { const selected = await originalPolicy(context); policies.push({ purpose: context.purpose, selected }); return selected; },
      spawnQoderCLIProcess: request => {
        const child = originalSpawn(request), process = { pid: child.pid, closed: false }; processes.push(process);
        child.on('close', () => { process.closed = true; }); return child;
      } } });
    const iterator = (async function* () {
      for await (const frame of (await opened).session) {
        if (frame.type === 'system' && frame.subtype === 'init') {
          init.push({ nativeId: frame.session_id, version: frame.qodercli_version, tools: frame.tools,
            mcpServers: frame.mcp_servers, skills: frame.skills, plugins: frame.plugins });
        }
        yield frame;
      }
    })();
    return Object.assign(iterator, { initializationResult: async () => (await opened).session.initializationResult(), close: async () => (await opened).close() }) as ReturnType<QoderQueryFactory>;
  };
  let text = '', failure: string | undefined;
  try {
    const result = await runQoderCanvasTurn({ agent: 'qoder', projectRoot, projectId: 'isolated-qoder-readonly', canvasId: 'fixture', threadId: 'once',
      model: 'dfmodel', reasoningEffort: 'low', skills: [], message: '只调用一次oxlyc_read_canvas，然后简短报告fixture-node的坐标。不要调用其他工具，不要修改或生成。',
      signal: controller.signal, onApproval: async () => false,
      onEvent: event => { if (event.type === 'runtime-status') fs.appendFileSync(path.join(projectRoot, 'events.jsonl'), JSON.stringify({ elapsedMs: Math.round(performance.now() - started), label: event.label }) + '\n'); } },
    { createQuery, createMcpClient: () => ({ listTools: async () => tools, callTool: async name => {
      calls.push(name); if (name !== 'oxlyc_read_canvas') throw new Error('Read-only fixture rejects this operation');
      return { content: [{ type: 'text', text: JSON.stringify({ nodes: [{ id: 'fixture-node', position: { x: 300, y: 200 } }], nextOffset: null }) }] };
    } }) });
    text = result.text;
  } catch (error) { failure = String(error); }
  finally {
    clearTimeout(timeout); controller.abort();
    fs.writeFileSync(path.join(projectRoot, 'summary.json'), JSON.stringify({ projectRoot, elapsedMs: Math.round(performance.now() - started),
      text, failure, calls, policies, init, processes }, null, 2));
  }
  console.log('QODER_READONLY_RESULT', projectRoot);
  expect(processes.every(process => process.closed)).toBe(true);
  expect(failure).toBeUndefined(); expect(calls).toEqual(['oxlyc_read_canvas']); expect(text).toContain('300'); expect(text).toContain('200');
}, 115_000);
