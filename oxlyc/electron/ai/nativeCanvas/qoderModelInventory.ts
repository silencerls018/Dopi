import { queryQoderCatalog } from '../qoderAgent/accountCatalog';
import type { ModelInfo } from '@qoder-ai/qoder-agent-sdk';
import { discoverConfiguredQoderEntry, resolveConfiguredQoderEntry } from '../qoderAgent/service';
import { buildQoderSdkOptions, type QoderQueryFactory } from '../qoderAgent/workerLaunch';
import { nativeAccountNetworkKey } from '../nativeAccountNetwork';
import { accountDisplayLabel } from '../accountDisplayLabel';
import type { NativeCanvasModel, NativeCanvasModels } from '../../shared/nativeCanvas';
import { qoderReasoningEfforts } from '../qoderAgent/reasoning';
import { canvasContextWindow } from '../../shared/canvasContextWindow';

/** Only explicit per-model public capabilities are exposed; CLI-wide flags are not a model contract. */
export function qoderCanvasModel(model: ModelInfo): NativeCanvasModel {
  const levels = qoderReasoningEfforts(model);
  const supported = levels.length ? levels : undefined;
  const declaredDefault = model.defaultEffort || Object.entries(model.thinking_config?.enabled?.efforts || {}).find(([, value]) => value.is_default)?.[0];
  const defaultEffort = supported?.includes(declaredDefault || '') ? declaredDefault : supported?.length === 1 ? supported[0] : undefined;
  return { id: model.value, name: model.displayName || model.value, isDefault: model.isDefault,
    ...canvasContextWindow(model.availableContextWindows?.length ? model.availableContextWindows
      : Object.values(model.context_config || {}).map(tier => tier.token_count),
      model.defaultContextWindow ?? Object.values(model.context_config || {}).find(tier => tier.is_default)?.token_count, model.maxInputTokens),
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
    if (!force && cache?.key === key && cache.result.models.length && cache.until > Date.now()) return cache.result;
    if (pending?.key === key) return pending.operation;
    let label: string | undefined;
    const operation = (async (): Promise<NativeCanvasModels> => {
      const controller = new AbortController();
      const options = buildQoderSdkOptions(entry, { prompt: '' }, controller);
      const { account, loggedIn, message, models } = await queryQoderCatalog(entry, options, controller, deps.createQuery);
      // Only return a verified, display-safe label through the account info endpoint.
      const email = typeof account?.email === 'string' && account.email.includes('@') ? account.email : undefined;
      label = accountDisplayLabel(account?.name !== account?.userId ? account?.name : undefined, email);
      const catalog = models.map(qoderCanvasModel);
      return { installed: true, loggedIn, message, models: [...new Map(catalog.map(model => [model.id, model])).values()] };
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
