import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { expect, it, vi } from 'vitest';
import { createMcpProtocol } from '../../capabilityCore/mcpProtocol';
import { CANVAS_ASSISTANT_METHODS } from '../../shared/canvasAssistant';
import type { RpcLaunch } from '../codexAgent/rpcClient';
import { nativeCanvasWorkBuddyArgs, runWorkBuddyCanvasTurn } from './workbuddyRuntime';
import { nativeCanvasSessionStore } from './sessionStore';
import { nativeCanvasTaskGuidance } from './taskGuidance';
import type { CanvasMcpResult, CanvasMcpTool } from './mcpClient';
import { withWorkBuddyModelCatalog } from './modelCatalog';

vi.mock('../workbuddyAgent/service', () => ({ resolveConfiguredWorkBuddyEntry: () => null }));

/** Explicit opt-in paired model experiment. Both arms use fake canvas receipts and never dispatch media. */
it.skipIf(process.env.OXLYC_WORKBUDDY_GUIDANCE_AB !== '1')('compares one matched baseline/improved Hy4 pair with the selected real Skill', async () => {
  const root = process.env.OXLYC_WORKBUDDY_AB_DIR!, skillPath = process.env.OXLYC_WORKBUDDY_AB_SKILL!;
  expect(path.isAbsolute(root)).toBe(true); expect(path.isAbsolute(skillPath)).toBe(true);
  const models = JSON.parse(fs.readFileSync(path.join(root, 'models-mcp-result.json'), 'utf8')) as CanvasMcpResult;
  const canvas = JSON.parse(fs.readFileSync(path.join(root, 'canvas-mcp-result.json'), 'utf8')) as CanvasMcpResult;
  const tools = await new Promise<CanvasMcpTool[]>((resolve, reject) => {
    const protocol = createMcpProtocol({ allowedMethods: CANVAS_ASSISTANT_METHODS, isAppOpen: () => true,
      invoke: async () => { throw new Error('Benchmark must not invoke the application'); },
      send: frame => {
        const value = frame as { error?: unknown; result?: { tools: CanvasMcpTool[] } };
        if (value.error) { reject(new Error('Cannot get public tool definitions')); return; }
        resolve(value.result!.tools.map(tool => ({ ...tool, inputSchema: { ...tool.inputSchema,
          properties: Object.fromEntries(Object.entries((tool.inputSchema.properties || {}) as Record<string, unknown>).filter(([key]) => key !== 'projectId')),
          ...(Array.isArray(tool.inputSchema.required) ? { required: tool.inputSchema.required.filter(key => key !== 'projectId') } : {}),
        } })));
      } });
    protocol.handleIncoming({ jsonrpc: '2.0', id: 1, method: 'tools/list' });
  });
  fs.writeFileSync(path.join(root, 'tool-directory.json'), JSON.stringify(tools, null, 2));
  console.log('AB_RUNTIME_LOADED', JSON.stringify({ root, toolCount: tools.length, catalogChars: JSON.stringify(models).length }));
  const summaries = [];
  for (const arm of ['baseline', 'improved'] as const) {
    const projectRoot = path.join(root, arm); fs.mkdirSync(projectRoot);
    let nativePid: number | undefined, firstTextMs: number | undefined;
    const calls: Array<{ name: string; atMs: number }> = [];
    const started = performance.now();
    const launch = ((bin: string, originalArgs: string[], options: Parameters<RpcLaunch>[2]) => {
      const args = [...originalArgs], index = args.indexOf('--append-system-prompt') + 1;
      expect(index).toBeGreaterThan(0);
      if (arm === 'baseline') {
        args[index] = args[index].replace(`${nativeCanvasTaskGuidance}\n`, '').replace(
          'You are the native WorkBuddy agent in the Oxlyc canvas. The provided oxlyc_canvas MCP tools can read and edit the current canvas when the task requires it.',
          'You are the native WorkBuddy agent in the Oxlyc canvas. Use the provided oxlyc_canvas MCP tools to read and edit the current canvas.');
        expect(args[index]).not.toContain('Match the work to the user request');
      } else expect(args[index]).toContain(nativeCanvasTaskGuidance);
      const child = spawn(bin, args, options); nativePid = child.pid; return child;
    }) as RpcLaunch;
    const input = { projectId: 'isolated-guidance-ab', canvasId: 'canvas-fixture', threadId: 'matched-new-thread', projectRoot, agent: 'workbuddy' as const,
      message: '写个比基尼美女的提示词', model: 'hy4free', selectedNodeIds: [],
      skills: [{ id: 'matched-midjourney-skill', name: 'midjourney-prompt-2.0', path: skillPath }], signal: new AbortController().signal,
      onApproval: async () => false,
      onEvent: (event: { type: string; label?: string }) => {
        if (event.type === 'content-delta') firstTextMs ??= Math.round(performance.now() - started);
        if (event.type === 'runtime-status') console.log('AB_PHASE', arm, Math.round(performance.now() - started), event.label);
      } };
    // This historical experiment varies only the guidance and pins both arms to its original tool catalog.
    const entry = { hostExe: path.join(process.env.LOCALAPPDATA!, 'codebuddy', 'bin', 'codebuddy.exe'), installDir: '' };
    const benchmarkClient = withWorkBuddyModelCatalog({ listTools: async () => tools, callTool: async (name, args) => {
        calls.push({ name, atMs: Math.round(performance.now() - started) });
        if (name === 'oxlyc_list_models') return structuredClone(models);
        if (name === 'oxlyc_read_canvas') return structuredClone(canvas);
        if (name === 'oxlyc_generate') return { isError: true, content: [{ type: 'text', text: 'Media generation is unavailable in this isolated benchmark. No request was submitted.' }] };
        if (name === 'oxlyc_create_image_node' || name === 'oxlyc_create_video_node' || name === 'oxlyc_add_nodes') {
          fs.writeFileSync(path.join(projectRoot, `simulated-${calls.length}.json`), JSON.stringify({ name, args }, null, 2));
          return { content: [{ type: 'text', text: JSON.stringify({ nodeIds: ['isolated-draft-node'] }, null, 2) }] };
        }
        return { content: [{ type: 'text', text: JSON.stringify({ ok: true }) }] };
    } });
    const result = await runWorkBuddyCanvasTurn({ ...input, execution: {
      instructions: nativeCanvasWorkBuddyArgs(entry).at(-1)!, mcpClient: benchmarkClient, beginTurn: () => () => {},
    } }, { launch, timeoutMs: 180_000, resolveEntry: () => entry });
    const elapsedMs = Math.round(performance.now() - started);
    const store = nativeCanvasSessionStore(input), id = store.read()!.nativeThreadId, hash = path.basename(path.dirname(store.workspace));
    const projectCatalog = path.join(os.homedir(), '.codebuddy', 'projects');
    const ownDirectory = fs.readdirSync(projectCatalog).find(name => name.endsWith(`-native-canvas-${hash}-workspace`) && name.includes(`-${arm}-`));
    expect(ownDirectory).toBeTruthy();
    const nativeLog = path.join(projectCatalog, ownDirectory!, `${id}.jsonl`);
    const rows = fs.readFileSync(nativeLog, 'utf8').trim().split('\n').map(line => JSON.parse(line));
    const usage = rows.flatMap(row => row.message?.usage ? [row.message.usage as Record<string, number>] : []);
    const final = rows.filter(row => row.type === 'message' && row.role === 'assistant').at(-1);
    const finalText = (final?.content || []).filter((item: { type: string }) => item.type === 'output_text').map((item: { text: string }) => item.text).join('');
    const nativeTools = rows.filter(row => row.type === 'function_call').map(row => ({ name: row.name,
      ...(row.name === 'Read' ? { file: path.basename(JSON.parse(row.arguments).file_path || '') } : {}) }));
    const modelSpans: Array<{ duration: number; model: string }> = [];
    const traceDirectory = path.join(os.homedir(), '.codebuddy', 'traces', String(nativePid));
    if (fs.existsSync(traceDirectory)) for (const file of fs.readdirSync(traceDirectory).filter(name => name.endsWith('.jsonl'))) {
      const frames = fs.readFileSync(path.join(traceDirectory, file), 'utf8').trim().split('\n').map(line => JSON.parse(line));
      if (!frames.some(frame => frame.span?.name === 'cli')) continue;
      for (const frame of frames) if (frame.type === 'span_end' && frame.span?.name?.startsWith('generation(')) modelSpans.push({ duration: frame.span.duration, model: frame.span.model });
    }
    const summary = { arm, model: input.model, elapsedMs, firstTextMs, nativePid, nativeLog, nativeThreadId: id,
      modelSpans, modelRounds: usage.length, usage, totalOutputTokens: usage.reduce((sum, value) => sum + value.output_tokens, 0),
      totalInputTokens: usage.reduce((sum, value) => sum + value.input_tokens, 0), nativeTools, canvasToolCalls: calls,
      finalTextChars: finalText.length, finalOnlyPromptCodeBlock: /^```[^\n]*\n[\s\S]*\n```$/.test(finalText.trim()),
      chatTextChars: result.text.length, createdNode: calls.some(call => /create_.*node|add_nodes/.test(call.name)),
      attemptedGeneration: calls.some(call => call.name === 'oxlyc_generate') };
    fs.writeFileSync(path.join(root, `${arm}-summary.json`), JSON.stringify(summary, null, 2));
    fs.writeFileSync(path.join(root, `${arm}-reply.txt`), result.text);
    summaries.push(summary); console.log('AB_ARM_DONE', JSON.stringify(summary));
    expect(summary.attemptedGeneration).toBe(false);
  }
  fs.writeFileSync(path.join(root, 'pair-summary.json'), JSON.stringify(summaries, null, 2));
  console.log('AB_PAIR_DONE', root);
}, 900_000);
