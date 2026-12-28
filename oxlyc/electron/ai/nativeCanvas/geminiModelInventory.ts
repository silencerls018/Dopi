import fs from 'node:fs';
import path from 'node:path';
import { readJsonFile, writeJsonFileAtomic } from '../../jsonFile';
import { getSettingsRoot } from '../../settings/settingsRoot';
import { uiText } from '../../i18n/uiText';
import type { NativeCanvasModels, NativeCanvasModel } from '../../shared/nativeCanvas';
import type { RpcLaunch } from '../codexAgent/rpcClient';
import { antigravityProbeEnv, resolveAntigravityAgentEntry } from '../antigravityAgent/workerLaunch';
import { safeAntigravityError } from '../antigravityAgent/responseProtocol';
import { nativeAccountNetworkKey } from '../nativeAccountNetwork';
import { GeminiCanvasRpc, assertGeminiCapabilities, geminiConfig, geminiObject, geminiOptions, initializeGemini } from './geminiAcp';
import { reasoningLevels } from './reasoning';
import { geminiModelOptions, selectGeminiConfig } from './geminiSelection';

// Reuse only IDs created for this catalog, and only if the CLI still lists them in our workspace.
// Some clients keep unused ACP sessions in memory, so a previous allocation alone cannot establish persistence.
async function modelProbeSessions(rpc: GeminiCanvasRpc, cwd: string, caps: Record<string, unknown>) {
  const file = path.join(path.dirname(cwd), 'model-sessions.json');
  const saved: unknown = fs.existsSync(file) ? readJsonFile(file) : {};
  if (!geminiObject(saved) || !Object.values(saved).every(id => typeof id === 'string' && /^[\w:-]{1,200}$/.test(id))) {
    throw new Error('Gemini 模型检测记录无效');
  }
  const owned = new Map(Object.entries(saved) as [string, string][]);
  const methods = geminiObject(caps.sessionCapabilities) ? caps.sessionCapabilities : {};
  const listed = new Set<string>();
  if (owned.size && geminiObject(methods.list)) {
    const seen = new Set<string>();
    let cursor = '';
    do {
      const page = await rpc.request('session/list', { cwd, ...(cursor && { cursor }) });
      if (!Array.isArray(page.sessions)) throw new Error('Gemini 未返回检测会话列表');
      for (const item of page.sessions) {
        if (geminiObject(item) && typeof item.cwd === 'string' && path.relative(cwd, item.cwd) === ''
          && typeof item.sessionId === 'string') listed.add(item.sessionId);
      }
      cursor = typeof page.nextCursor === 'string' ? page.nextCursor : '';
      if (cursor && seen.has(cursor)) throw new Error('Gemini 检测会话列表分页重复');
      seen.add(cursor);
    } while (cursor);
  }
  return async (slot: string) => {
    const id = owned.get(slot);
    const params = { cwd, mcpServers: [] };
    if (id && listed.has(id)) {
      const session = await rpc.request(geminiObject(methods.resume) ? 'session/resume' : 'session/load', { ...params, sessionId: id });
      if (session.sessionId !== undefined && session.sessionId !== id) throw new Error('Gemini 恢复了不同的检测会话');
      return { ...session, sessionId: id };
    }
    const result = await rpc.request('session/new', params);
    if (typeof result.sessionId !== 'string' || !/^[\w:-]{1,200}$/.test(result.sessionId)) throw new Error('Antigravity 未返回检测会话标识');
    if (geminiObject(methods.list)) {
      owned.set(slot, result.sessionId);
      writeJsonFileAtomic(file, Object.fromEntries(owned));
    }
    return { ...result, sessionId: result.sessionId };
  };
}

/** Query real ACP account/config metadata only; no prompt, model completion, global setting or account write. */
export function createGeminiCanvasModelInventory(dependencies: { resolveEntry?: typeof resolveAntigravityAgentEntry; launch?: RpcLaunch;
  timeoutMs?: number; networkKey?: () => string } = {}): (force: boolean) => Promise<NativeCanvasModels> {
  let cached: { key: string; until: number; value: NativeCanvasModels } | undefined;
  let pending: { key: string; value: Promise<NativeCanvasModels> } | undefined;
  return async force => {
    const entry = (dependencies.resolveEntry || resolveAntigravityAgentEntry)();
    if (!entry) return { installed: false, loggedIn: false, message: '未找到 Antigravity 官方 CLI（agy），请在模型连接中安装并登录', models: [] };
    const key = JSON.stringify([entry.hostExe, fs.existsSync(entry.hostExe) ? fs.statSync(entry.hostExe).mtimeMs : 0,
      (dependencies.networkKey || (() => nativeAccountNetworkKey('antigravity')))()]);
    if (!force && cached?.key === key && cached.until > Date.now()) return structuredClone(cached.value);
    if (pending?.key === key) return structuredClone(await pending.value);
    const probe = async (): Promise<NativeCanvasModels> => {
      let rpc: GeminiCanvasRpc | undefined, timer: NodeJS.Timeout | undefined;
      try {
        const cwd = path.join(getSettingsRoot(), 'native-canvas', 'gemini', 'Dopi 模型列表');
        fs.mkdirSync(cwd, { recursive: true });
        rpc = new GeminiCanvasRpc(entry.hostExe, cwd, antigravityProbeEnv(), dependencies.launch);
        const connection = rpc;
        timer = setTimeout(() => connection.close(new Error('读取 Antigravity 模型超时，请检查账号登录和代理设置')), dependencies.timeoutMs ?? 45_000);
        connection.onFrame = frame => { if (frame.method && frame.id !== undefined) connection.respondError(frame.id, 'Metadata probe does not execute tools'); };
        const caps = assertGeminiCapabilities(await initializeGemini(connection));
        const open = await modelProbeSessions(connection, cwd, caps);
        const catalog = await open('catalog');
        const opened = new Set([catalog.sessionId]);
        const defaultModel = geminiConfig(catalog, 'model')?.currentValue;
        const models: NativeCanvasModel[] = [];
        let authenticationFailures = 0;
        for (const model of geminiModelOptions(catalog)) {
          const row: NativeCanvasModel = { id: model.value, name: model.name, isDefault: model.value === defaultModel };
          try {
            // A dedicated session per non-default model keeps effort settings isolated.
            const session = model.value === defaultModel ? catalog : await open('model:' + model.value);
            opened.add(session.sessionId);
            const selected = await selectGeminiConfig(connection, session.sessionId, 'model', model.value);
            const thought = geminiConfig(selected, 'thought_level');
            const levels = reasoningLevels(geminiOptions(thought).map(option => option.value));
            if (levels) {
              row.reasoningEfforts = levels;
              if (typeof thought?.currentValue === 'string' && levels.includes(thought.currentValue)) row.defaultReasoningEffort = thought.currentValue;
            }
          } catch (error) {
            // Keep advertised but rejected choices visible with their actual failure, without hiding the rest.
            const failure = safeAntigravityError(error);
            if (failure.code === 'authentication_error') authenticationFailures++;
            row.unavailableReason = failure.message;
          }
          models.push(row);
        }
        if (geminiObject(caps.sessionCapabilities) && geminiObject(caps.sessionCapabilities.close)) {
          const detachTimeout = setTimeout(() => connection.close(), 2000);
          try { await Promise.allSettled([...opened].map(sessionId => connection.request('session/close', { sessionId }))); }
          finally { clearTimeout(detachTimeout); }
        }
        if (!models.length) throw new Error('Antigravity ACP 未提供模型目录');
        if (authenticationFailures === models.length) return { installed: true, loggedIn: false, models: [],
          message: uiText('antigravityIsNotSignedInRunAgyIn') };
        return { installed: true, loggedIn: true, message: '', capabilityNote: '通过本机 Antigravity 连接；模型和推理档位按客户端实际返回显示。', models };
      } catch (error) {
        const failure = safeAntigravityError(error);
        return { installed: true, loggedIn: false, models: [],
          message: failure.code === 'authentication_error' ? uiText('antigravityIsNotSignedInRunAgyIn') : failure.message };
      } finally {
        clearTimeout(timer); rpc?.close(); if (rpc) await rpc.stopped;
      }
    };
    const request = pending ? pending.value.then(probe, probe) : probe(); pending = { key, value: request };
    try {
      const value = await request;
      if (value.loggedIn && value.models.some(model => !model.unavailableReason)) cached = { key, until: Date.now() + 5 * 60_000, value }; else cached = undefined;
      return structuredClone(value);
    } finally { if (pending?.value === request) pending = undefined; }
  };
}
