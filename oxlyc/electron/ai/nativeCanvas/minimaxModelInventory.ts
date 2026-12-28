import fs from 'node:fs';
import { createHash } from 'node:crypto';
import os from 'node:os';
import path from 'node:path';
import { readJsonFile, writeJsonFileAtomic } from '../../jsonFile';
import { getSettingsRoot } from '../../settings/settingsRoot';
import { canvasContextWindow } from '../../shared/canvasContextWindow';
import type { NativeCanvasModels, NativeCanvasModel } from '../../shared/nativeCanvas';
import type { RpcLaunch } from '../codexAgent/rpcClient';
import { buildNativeAccountEnv, nativeAccountNetworkKey } from '../nativeAccountNetwork';
import { MiniMaxCanvasRpc, assertMiniMaxCapabilities, authenticateMiniMax, initializeMiniMax, miniMaxConfig,
  miniMaxError, MiniMaxLoginRequired, miniMaxObject, miniMaxOptions, resolveMiniMaxCanvasEntry, type MiniMaxJson } from './minimaxAcp';
import { reasoningLevels } from './reasoning';

/** ACP model values encode provider/model/variant. They are opaque: do not normalize or filter by brand. */
export const miniMaxModelOptions = (session: MiniMaxJson): Array<{ value: string; name: string }> => miniMaxOptions(miniMaxConfig(session, 'model'));

/** MCode uses canonical decimal strings as ACP option IDs, and display labels such as "1M". */
export function miniMaxContextWindow(session: MiniMaxJson) {
  const config = miniMaxConfig(session, 'contextWindow');
  const tokens = (value: unknown) => typeof value === 'string' && /^[1-9]\d*$/.test(value) ? Number(value) : undefined;
  return canvasContextWindow(miniMaxOptions(config).map(option => tokens(option.value)), tokens(config?.currentValue));
}

// From 0.7.10 MCode keeps unused session/new IDs in memory, including model/effort changes.
// Older releases persist the ID. Resume only the metadata session DOPI created for this profile.
async function openModelSession(rpc: MiniMaxCanvasRpc, cwd: string, initialized: MiniMaxJson) {
  const version = miniMaxObject(initialized.agentInfo) ? String(initialized.agentInfo.version) : '';
  const numbers = /^(\d+)\.(\d+)\.(\d+)(?:\+.*)?$/.exec(version);
  const ephemeral = numbers && (+numbers[1] > 0 || +numbers[2] > 7 || (+numbers[2] === 7 && +numbers[3] >= 10));
  const params = { cwd, mcpServers: [] };
  if (ephemeral) return rpc.request('session/new', params);
  const record = path.join(path.dirname(cwd), 'model-session.json');
  if (fs.existsSync(record)) {
    const saved = readJsonFile(record);
    if (typeof saved !== 'string' || !/^[\w:-]{1,200}$/.test(saved)) throw new Error('MiniMax 模型查询会话记录无效');
    const caps = assertMiniMaxCapabilities(initialized, true);
    const resume = miniMaxObject(caps.sessionCapabilities) && miniMaxObject(caps.sessionCapabilities.resume);
    try {
      const session = await rpc.request(resume ? 'session/resume' : 'session/load', { ...params, sessionId: saved });
      if (session.sessionId !== undefined && session.sessionId !== saved) throw new Error('MiniMax 返回了不同的模型查询会话');
      return { ...session, sessionId: saved };
    } catch (error) {
      if (!(error instanceof Error) || error.message !== 'Resource not found: ' + saved) throw error;
    }
  }
  const session = await rpc.request('session/new', params);
  if (typeof session.sessionId !== 'string' || !/^[\w:-]{1,200}$/.test(session.sessionId)) throw new Error('MiniMax Code 未返回模型探测会话标识');
  writeJsonFileAtomic(record, session.sessionId);
  return session;
}

/** Queries native authentication and metadata without inference or global preference changes. */
export function createMiniMaxCanvasModelInventory(dependencies: { resolveEntry?: typeof resolveMiniMaxCanvasEntry; launch?: RpcLaunch;
  timeoutMs?: number; networkKey?: () => string } = {}): (force: boolean) => Promise<NativeCanvasModels> {
  let cached: { key: string; until: number; value: NativeCanvasModels } | undefined;
  let pending: { key: string; value: Promise<NativeCanvasModels> } | undefined;
  return async force => {
    const entry = (dependencies.resolveEntry || resolveMiniMaxCanvasEntry)();
    if (!entry) return { installed: false, loggedIn: false, message: '点击「安装」获取 MiniMax Code，安装完成后即可登录。', models: [] };
    const env = buildNativeAccountEnv('minimax');
    const key = JSON.stringify([entry, fs.existsSync(entry.cliPath) ? fs.statSync(entry.cliPath).mtimeMs : 0,
      env.MINIMAX_DATA_DIR || env.MAVIS_DATA_DIR || '', (dependencies.networkKey || (() => nativeAccountNetworkKey('minimax')))()]);
    if (!force && cached?.key === key && cached.until > Date.now()) return structuredClone(cached.value);
    if (pending?.key === key) return structuredClone(await pending.value);
    const probe = async (): Promise<NativeCanvasModels> => {
      let rpc: MiniMaxCanvasRpc | undefined, timer: NodeJS.Timeout | undefined, ownedSession = '';
      try {
        const profile = createHash('sha256').update(path.resolve(env.MINIMAX_DATA_DIR || env.MAVIS_DATA_DIR || os.homedir())).digest('hex');
        const cwd = path.join(getSettingsRoot(), 'native-canvas', 'minimax', profile, 'Dopi 模型列表');
        fs.mkdirSync(cwd, { recursive: true });
        rpc = new MiniMaxCanvasRpc(entry, cwd, env, dependencies.launch);
        const connection = rpc;
        timer = setTimeout(() => connection.close(new Error('读取 MiniMax Code 模型超时，请检查官方 CLI 登录和代理设置')), dependencies.timeoutMs ?? 45_000);
        connection.onFrame = frame => { if (frame.method && frame.id !== undefined) connection.respondError(frame.id, 'Metadata probe does not execute tools'); };
        const initialized = await initializeMiniMax(connection);
        assertMiniMaxCapabilities(initialized);
        // initialize is anonymous. Authentication is an explicit native assertion, not inferred from model names.
        await authenticateMiniMax(connection);
        const session = await openModelSession(connection, cwd, initialized);
        ownedSession = typeof session.sessionId === 'string' ? session.sessionId : '';
        if (!ownedSession) throw new Error('MiniMax Code 未返回模型探测会话标识');
        const defaultModel = miniMaxConfig(session, 'model')?.currentValue;
        const models: NativeCanvasModel[] = [];
        let incomplete = false;
        let authenticationFailures = 0;
        for (const model of miniMaxModelOptions(session)) {
          // Model/effort are session-scoped in official ACP. Never set the process/global permissionMode here.
          // Read each echo afresh: a failed native configuration request may have partially changed its session.
          let selected: MiniMaxJson;
          try {
            selected = await connection.request('session/set_config_option', { sessionId: ownedSession, configId: 'model', value: model.value });
            if (miniMaxConfig(selected, 'model')?.currentValue !== model.value) throw new Error('模型配置未确认');
          } catch (error) {
            if (error instanceof MiniMaxLoginRequired) authenticationFailures++;
            incomplete = true;
            models.push({ id: model.value, name: model.name, isDefault: model.value === defaultModel,
              unavailableReason: 'MiniMax Code 未确认此模型，请刷新模型列表后重试。' });
            continue;
          }
          const thought = miniMaxConfig(selected, 'thinkingEffort');
          const levels = reasoningLevels(miniMaxOptions(thought).map(option => option.value));
          models.push({ id: model.value, name: model.name, isDefault: model.value === defaultModel,
            ...miniMaxContextWindow(selected),
            ...(levels ? { reasoningEfforts: levels, ...(typeof thought?.currentValue === 'string' && levels.includes(thought.currentValue)
              ? { defaultReasoningEffort: thought.currentValue } : {}) } : {}) });
        }
        if (!models.length) return { installed: true, loggedIn: true, models, message: 'MiniMax Code 已登录，但未返回可用模型。请检查账号地区和模型权限后重试。' };
        if (authenticationFailures === models.length) throw new MiniMaxLoginRequired();
        if (typeof defaultModel === 'string' && models.at(-1)?.id !== defaultModel) {
          try { await connection.request('session/set_config_option', { sessionId: ownedSession, configId: 'model', value: defaultModel }); }
          catch { incomplete = true; }
        }
        return { installed: true, loggedIn: true, message: '', capabilityNote: '沿用 MiniMax CLI 已配置的扩展，画布选择的 Skill 仅用于本轮。'
          + (incomplete ? '部分模型的配置未能确认，可刷新重试。' : ''), models };
      } catch (error) {
        return { installed: true, loggedIn: false, message: miniMaxError(error).message, models: [] };
      } finally {
        // close only detaches our own probe. Do not call unsupported session/delete or edit native storage.
        if (ownedSession && rpc) {
          const cleanup = setTimeout(() => rpc?.close(), 2000);
          try { await rpc.request('session/close', { sessionId: ownedSession }); } catch { /* Process cleanup also detaches it. */ }
          finally { clearTimeout(cleanup); }
        }
        clearTimeout(timer); rpc?.close(); if (rpc) await rpc.stopped;
      }
    };
    // A changed proxy can invalidate the cache while the previous refresh is still configuring the same legacy probe.
    const request = pending ? pending.value.then(probe, probe) : probe();
    pending = { key, value: request };
    try {
      const value = await request;
      if (value.loggedIn && value.models.some(model => !model.unavailableReason)) cached = { key, until: Date.now() + 5 * 60_000, value }; else cached = undefined;
      return structuredClone(value);
    } finally { if (pending?.value === request) pending = undefined; }
  };
}
