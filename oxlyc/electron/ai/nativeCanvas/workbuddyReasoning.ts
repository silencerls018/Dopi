import { assertNativeReasoning, reasoningLevels } from './reasoning';

type Json = Record<string, unknown>;
const object = (value: unknown): value is Json => !!value && typeof value === 'object' && !Array.isArray(value);
function thoughtOption(response: Json): Json | undefined {
  return Array.isArray(response.configOptions)
    ? response.configOptions.find((option): option is Json => object(option) && option.id === 'thought_level') : undefined;
}
function supported(option: Json | undefined) {
  return reasoningLevels(Array.isArray(option?.options) ? option.options.filter(object)
    .map(item => item.value).filter(value => value !== 'enabled' && value !== 'disabled') : undefined);
}

export function assertWorkBuddyModel(response: Json, expected: string) {
  const model = Array.isArray(response.configOptions)
    ? response.configOptions.find((option): option is Json => object(option) && option.id === 'model') : undefined;
  if (model?.currentValue !== expected) throw new Error('WorkBuddy 未确认模型切换，本轮未发送');
}

export function assertWorkBuddyReasoning(response: Json, effort: string) {
  const updated = thoughtOption(response);
  if (updated?.currentValue !== effort || !supported(updated)?.includes(effort)) {
    throw new Error('WorkBuddy 未应用所选推理强度，已取消发送；请刷新模型列表后重试');
  }
}

/** ACP accepts unsupported values and only clamps later during inference. Check the actual
 * session/model option list before setting, then verify its echoed value before prompting. */
export async function applyWorkBuddyReasoning(rpc: { request(method: string, params: Json): Promise<Json> },
  sessionId: string, effort: string, response: Json, signal: AbortSignal, selectModel?: string): Promise<Json> {
  signal.throwIfAborted();
  if (selectModel) {
    // Standard set_model returns only modelId; the config API returns refreshed options
    // for the new model, avoiding validation against the previously loaded model's levels.
    response = await rpc.request('session/set_config_option', { sessionId, configId: 'model', value: selectModel });
    signal.throwIfAborted();
    assertWorkBuddyModel(response, selectModel);
  }
  const option = thoughtOption(response);
  assertNativeReasoning({ name: selectModel || '当前 WorkBuddy 模型', reasoningEfforts: supported(option) }, effort);
  signal.throwIfAborted();
  const applied = await rpc.request('session/set_config_option', { sessionId, configId: 'thought_level', value: effort });
  signal.throwIfAborted();
  assertWorkBuddyReasoning(applied, effort);
  return applied;
}
