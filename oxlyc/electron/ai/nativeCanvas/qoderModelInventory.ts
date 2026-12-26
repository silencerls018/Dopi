import os from 'node:os';
import { query, type ModelInfo, type Query } from '@qoder-ai/qoder-agent-sdk';
import { discoverConfiguredQoderEntry, resolveConfiguredQoderEntry } from '../qoderAgent/service';
import { buildQoderSdkOptions, type QoderQueryFactory } from '../qoderAgent/workerLaunch';
import { nativeAccountNetworkKey } from '../nativeAccountNetwork';
import { accountDisplayLabel } from '../accountDisplayLabel';
import type { NativeCanvasModel, NativeCanvasModels } from '../../shared/nativeCanvas';
import { reasoningLevels } from './reasoning';
import { canvasContextWindow } from '../../shared/canvasContextWindow';
import { uiText } from '../../i18n/uiText';

/** Only explicit per-model public capabilities are exposed; CLI-wide flags are not a model contract. */
export function qoderCanvasModel(model: ModelInfo): NativeCanvasModel {
  const enabled = model.efforts?.length ? model.efforts : Object.keys(model.thinking_config?.enabled?.efforts || {});
  const levels = [...enabled];
  if ((model.supportsDisabled === true || model.thinking_config?.disabled) && !levels.includes('none')) levels.unshift('none');
  const order = ['none', 'minimal', 'low', 'medium', 'high', 'xhigh', 'max'];
  if (levels.every(level => order.includes(level))) levels.sort((a, b) => order.indexOf(a) - order.indexOf(b));
  const supported = reasoningLevels(levels);
  const declaredDefault = model.defaultEffort || Object.entries(model.thinking_config?.enabled?.efforts || {}).find(([, value]) => value.is_default)?.[0];
  // Qoder has no historical canvas preference. Keep its advertised default,
  // rather than applying the old Codex/WorkBuddy medium compatibility policy.
  const defaultEffort = supported?.includes(declaredDefault || '') ? declaredDefault : supported?.length === 1 ? supported[0] : undefined;
  return { id: model.value, name: model.displayName || model.value, isDefault: model.isDefault,
    ...canvasContextWindow(Object.values(model.context_config || {}).map(tier => tier.token_count),
      Object.values(model.context_config || {}).find(tier => tier.is_default)?.token_count),
    ...(supported ? { reasoningEfforts: supported } : {}), ...(defaultEffort ? { defaultReasoningEffort: defaultEffort } : {}) };
}

/** One account catalog probe supplies availability, models and reasoning; no inference is requested. */
export function createQoderCanvasModelInventory(deps: { resolveEntry?: typeof resolveConfiguredQoderEntry; createQuery?: QoderQueryFactory } = {}) {
  let cache: { key: string; until: number; result: NativeCanvasModels; label?: string } | undefined;
  let pending: { key: string; operation: Promise<NativeCanvasModels> } | undefined;
  const resolveEntry = deps.resolveEntry || resolveConfiguredQoderEntry;
  const currentLabel = () => {
    if (!cache?.label || pending || cache.until <= Date.now()) return
    const entry = resolveEntry()
    if (entry && cache.key === JSON.stringify([entry, nativeAccountNetworkKey('qoder')])) return cache.label
  }
  const read = async (force: boolean): Promise<NativeCanvasModels> => {
    const entry = deps.resolveEntry ? resolveEntry() : await discoverConfiguredQoderEntry();
    if (!entry) { cache = undefined; return { installed: false, loggedIn: false, message: '未找到本机 Qoder，请在账号设置中安装并登录', models: [] }; }
    const key = JSON.stringify([entry, nativeAccountNetworkKey('qoder')]);
    if (!force && cache?.key === key && cache.until > Date.now()) return cache.result;
    if (pending?.key === key) return pending.operation;
    let label: string | undefined;
    const operation = (async (): Promise<NativeCanvasModels> => {
      const controller = new AbortController();
      const timeout = setTimeout(() => controller.abort(), 30_000);
      let session: Query | undefined;
      try {
        session = (deps.createQuery || query)({ prompt: (async function* () {})(), options: {
          ...buildQoderSdkOptions(entry, { prompt: '' }, controller), cwd: os.tmpdir(), controlRequestTimeoutMs: 25_000,
          systemPrompt: 'Native canvas model inventory. Do not submit inference.',
        } });
        const account = (await session.initializationResult())?.account;
        // The SDK already includes the active user in this response. Keep it out of model lists and prompts.
        const email = typeof account?.email === 'string' && account.email.includes('@') ? account.email : undefined;
        label = accountDisplayLabel(account?.name !== account?.userId ? account?.name : undefined, email);
        const models = (await session.getAvailableModels({ fetchStrategy: 'live' }))
          .filter(model => model.isEnabled !== false && typeof model.value === 'string' && model.value.length > 0)
          .map(qoderCanvasModel);
        if (!models.length) throw new Error('Qoder 未返回可用模型，请检查账号或更新本机 CLI');
        return { installed: true, loggedIn: true, message: '', models: [...new Map(models.map(model => [model.id, model])).values()] };
      } catch (error) {
        if (!controller.signal.aborted && /not logged in|not signed in|authentication required|unauthenticated|尚未登录/i.test(String(error))) {
          return { installed: true, loggedIn: false, message: uiText('canvasAccountSignedOutQoder'), models: [] };
        }
        return { installed: true, loggedIn: false, message: controller.signal.aborted ? 'Qoder 模型目录查询超时，请重试' : '无法读取 Qoder 账号模型，请在账号设置中检查登录', models: [] };
      } finally { clearTimeout(timeout); await session?.close(); }
    })();
    const current = { key, operation }; pending = current;
    try {
      const result = await operation;
      if (pending === current) cache = result.loggedIn ? { key, until: Date.now() + 5 * 60_000, result, label } : undefined;
      return result;
    } finally { if (pending === current) pending = undefined; }
  };
  return Object.assign(read, { currentLabel });
}
