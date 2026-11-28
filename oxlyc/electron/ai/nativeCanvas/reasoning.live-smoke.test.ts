import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { expect, it } from 'vitest';
import { resolveCodexAgentEntry } from '../codexAgent/service';
import { listCodexModels } from '../codexAgent/workerLaunch';
import { resolveConfiguredWorkBuddyEntry } from '../workbuddyAgent/service';
import { readOfficialCodeBuddyModels, getOfficialCodeBuddyModelInventorySnapshot } from '../workbuddyAgent/officialSdk';
import type { RpcLaunch } from '../codexAgent/rpcClient';
import { runNativeCanvasTurn, type NativeCanvasTurnInput } from './runtime';
import { runWorkBuddyCanvasTurn } from './workbuddyRuntime';
import { nativeCanvasSessionStore } from './sessionStore';

/** Public metadata only: verifies the shared SDK inventory, without submitting a prompt. */
it.skipIf(process.env.OXLYC_NATIVE_REASONING_METADATA_SMOKE !== '1')('reads current WorkBuddy reasoning capabilities from the shared catalog snapshot', async () => {
  const entry = resolveConfiguredWorkBuddyEntry(); expect(entry).toBeTruthy();
  const models = await readOfficialCodeBuddyModels(entry!, true);
  const snapshot = await getOfficialCodeBuddyModelInventorySnapshot(entry!);
  expect(snapshot?.models).toBe(models);
  expect(snapshot?.models.some(model => model.id === snapshot.defaultModelId)).toBe(true);
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'oxlyc-native-reasoning-metadata-'));
  const report = { defaultModelId: snapshot?.defaultModelId,
    models: models.filter(model => ['hy4free', 'deepseek-v4.1-flash', 'glm-5.3'].includes(model.id))
      .map(model => ({ id: model.id, supportedEfforts: model.reasoning?.supportedEfforts, providerDefault: model.reasoning?.defaultEffort })) };
  fs.writeFileSync(path.join(root, 'metadata.json'), JSON.stringify(report, null, 2));
  console.log('REASONING_METADATA_PASS', JSON.stringify({ root, ...report }));
}, 45_000);

/** Opt-in: four minimal text turns verify low→high across native cold resumes.
 * The only canvas tool is a fake read; no production canvas or media endpoint is reachable. */
it.skipIf(process.env.OXLYC_NATIVE_REASONING_SMOKE !== '1')('uses explicit supported reasoning on Codex and WorkBuddy new/resumed sessions', async () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'oxlyc-native-reasoning-smoke-'));
  const agents = (['codex', 'workbuddy'] as const).filter(agent => !process.env.OXLYC_NATIVE_REASONING_AGENT || process.env.OXLYC_NATIVE_REASONING_AGENT === agent);
  expect(agents.length).toBeGreaterThan(0);
  const codexEntry = resolveCodexAgentEntry(), workbuddyEntry = resolveConfiguredWorkBuddyEntry();
  if (agents.includes('codex')) expect(codexEntry).toBeTruthy();
  if (agents.includes('workbuddy')) expect(workbuddyEntry).toBeTruthy();
  const codexModels = agents.includes('codex') ? await listCodexModels(codexEntry!.hostExe) : [];
  const codexModel = codexModels.find(model => model.isDefault && ['low', 'high'].every(level => model.supportedReasoningEfforts?.some(option => option.reasoningEffort === level)))
    || codexModels.find(model => ['low', 'high'].every(level => model.supportedReasoningEfforts?.some(option => option.reasoningEffort === level)));
  if (agents.includes('workbuddy')) await readOfficialCodeBuddyModels(workbuddyEntry!);
  const workbuddyModels = workbuddyEntry ? await getOfficialCodeBuddyModelInventorySnapshot(workbuddyEntry) : undefined;
  const workbuddyModel = workbuddyModels?.models.find(model => model.id === (process.env.OXLYC_REASONING_WORKBUDDY_MODEL || 'deepseek-v4.1-flash'));
  if (agents.includes('codex')) expect(codexModel).toBeTruthy();
  if (agents.includes('workbuddy')) {
    expect(workbuddyModel?.reasoning?.supportedEfforts).toContain('low');
    expect(workbuddyModel?.reasoning?.supportedEfforts).toContain('high');
  }
  const reports = [];
  for (const agent of agents) {
    const projectRoot = path.join(root, agent); fs.mkdirSync(projectRoot);
    const model = agent === 'codex' ? codexModel!.id : workbuddyModel!.id;
    const calls: string[] = [];
    const createMcpClient = () => ({ listTools: async () => [{ name: 'oxlyc_read_canvas', description: 'Read the isolated fixture only.', inputSchema: { type: 'object', properties: {} } }],
      callTool: async (name: string) => { calls.push(name); return { content: [{ type: 'text', text: '{"nodes":[]}' }] }; } });
    let nativeId = '';
    for (const reasoningEffort of ['low', 'high']) {
      const started = performance.now();
      const input: NativeCanvasTurnInput = { agent, projectRoot, projectId: `isolated-${agent}`, canvasId: 'fixture', threadId: 'effort-resume',
        model, reasoningEffort, message: '只回复 OK，不调用任何工具。', skills: [], signal: new AbortController().signal,
        onApproval: async () => false, onEvent: event => { if (event.type === 'runtime-status') console.log('REASONING_PHASE', agent, reasoningEffort, event.label); } };
      const receipts: Array<{ method: string; requested?: unknown; returned?: unknown }> = [];
      const launch: RpcLaunch = ((...args: Parameters<typeof spawn>) => {
        const child = spawn(...args);
        const requests = new Map<number, string>(); let buffer = '';
        const write = child.stdin!.write.bind(child.stdin!);
        child.stdin!.write = ((...values: Parameters<typeof write>) => {
          try {
            const frame = JSON.parse(String(values[0]));
            if (['thread/start', 'thread/resume', 'turn/start'].includes(frame.method)) {
              requests.set(frame.id, frame.method);
              receipts.push({ method: frame.method, requested: frame.params.effort || frame.params.config?.model_reasoning_effort });
            }
          } catch { /* Non-JSON writes cannot be metadata receipts. */ }
          return write(...values);
        }) as typeof child.stdin.write;
        child.stdout!.on('data', chunk => {
          buffer += String(chunk); let newline;
          while ((newline = buffer.indexOf('\n')) >= 0) {
            const line = buffer.slice(0, newline); buffer = buffer.slice(newline + 1);
            try {
              const frame = JSON.parse(line), method = requests.get(frame.id);
              if (method && frame.result?.reasoningEffort) receipts.push({ method, returned: frame.result.reasoningEffort });
            } catch { /* Ignore other native output. */ }
          }
        });
        return child;
      }) as RpcLaunch;
      const result = agent === 'codex'
        ? await runNativeCanvasTurn(input, { resolveEntry: () => codexEntry, createMcpClient, launch })
        : await runWorkBuddyCanvasTurn(input, { resolveEntry: () => workbuddyEntry, createMcpClient });
      const saved = nativeCanvasSessionStore(input).read()!.nativeThreadId;
      if (nativeId) expect(saved).toBe(nativeId); else nativeId = saved;
      expect(result.text.trim()).toMatch(/^OK[.!！。]?$/i);
      if (agent === 'codex') {
        expect(receipts.filter(receipt => receipt.requested).every(receipt => receipt.requested === reasoningEffort)).toBe(true);
        expect(receipts.some(receipt => receipt.returned === reasoningEffort)).toBe(true);
      }
      reports.push({ agent, model, reasoningEffort, elapsedMs: Math.round(performance.now() - started), nativeId, text: result.text.trim(), receipts });
    }
    expect(calls).toEqual([]);
  }
  fs.writeFileSync(path.join(root, 'results.json'), JSON.stringify(reports, null, 2));
  console.log('REASONING_SMOKE_PASS', JSON.stringify({ root, reports }));
}, 300_000);
