import { geminiConfig, geminiObject, geminiOptions, type GeminiCanvasRpc, type GeminiJson } from './geminiAcp';

/** The installed agent owns this catalog, including non-Gemini model families. */
export function geminiModelOptions(session: GeminiJson): Array<{ value: string; name: string }> {
  const config = geminiConfig(session, 'model');
  const options = config ? geminiOptions(config) : geminiObject(session.models) && Array.isArray(session.models.availableModels)
    ? session.models.availableModels.flatMap(model => geminiObject(model) && typeof model.modelId === 'string'
      ? [{ value: model.modelId, name: typeof model.name === 'string' ? model.name : model.modelId }] : []) : [];
  return [...new Map(options.filter(option => !!option.value).map(option => [option.value, option])).values()];
}

/** A set response is a fresh configuration snapshot, never evidence from the previous model. */
export async function selectGeminiConfig(rpc: Pick<GeminiCanvasRpc, 'request'>, sessionId: string, configId: string, value: string): Promise<GeminiJson> {
  const response = await rpc.request('session/set_config_option', { sessionId, configId, value });
  if (geminiConfig(response, configId)?.currentValue !== value) {
    const label = configId === 'model' ? '模型切换' : configId === 'thought_level' ? '推理强度' : '审批模式';
    throw new Error(`Antigravity 未确认${label}，本轮未发送`);
  }
  return response;
}
