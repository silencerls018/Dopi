import { createNativeCanvasModelInventory } from '../ai/nativeCanvas/modelInventory';
import { assertNativeReasoning } from '../ai/nativeCanvas/reasoning';
import { isNativeCanvasAgent, NATIVE_CANVAS_AGENTS, NATIVE_CANVAS_AGENT_NAMES } from '../shared/nativeCanvas';
import { resolveGeneralApiRuntime } from '../roles/roleProfileStore';
import { musicCatalogSettingsView } from './musicCatalogBridge';
import { readMusicSettings, saveMusicSettings } from './musicSettings';
import { musicExecutionSelection } from './musicExecutionSelection';
import type { MusicAnalysisSource, MusicExecution, MusicSettingsUpdate, MusicSettingsView } from './musicContract';

const inventory = createNativeCanvasModelInventory();
/** Same inventory as canvas. Opening Hermes never probes unrelated native accounts. */
export async function musicAnalysisSettingsView(refreshSource?: string): Promise<MusicSettingsView> {
  const view = musicCatalogSettingsView();
  const execution = musicExecutionSelection(view.settings);
  const agent = isNativeCanvasAgent(refreshSource) ? refreshSource : execution.mode === 'native' ? execution.agent : undefined;
  const sources: MusicAnalysisSource[] = NATIVE_CANVAS_AGENTS.map(id => ({ id, label: NATIVE_CANVAS_AGENT_NAMES[id],
    kind: 'client', available: true, message: '选择后检查本机账号；复用画布原生接入', models: [] }));
  let analysisStatus = view.analysisStatus || '';
  if (agent) {
    const source = sources.find(item => item.id === agent)!;
    try {
      const status = await inventory(refreshSource === agent, agent);
      Object.assign(source, { available: status.installed && status.loggedIn, message: status.message,
        currentModel: status.models.find(model => model.isDefault)?.id || '',
        models: status.models.map(model => ({ value: model.id, label: model.name })) });
      if (!source.available) analysisStatus = status.message || '请在主设置中安装并登录这个原生工具';
      else if (execution.mode === 'native' && execution.model && !source.models.some(model => model.value === execution.model)) {
        analysisStatus = '已选模型当前不可用，请刷新后重新选择';
      }
    } catch (error) { source.available = false; source.message = analysisStatus = error instanceof Error ? error.message : '账号检查失败'; }
  }
  let runtime: ReturnType<typeof resolveGeneralApiRuntime> = null;
  if (execution.mode === 'hermes') {
    try { runtime = resolveGeneralApiRuntime(); }
    catch (error) { analysisStatus = error instanceof Error ? error.message : 'Hermes 模型配置读取失败'; }
    if (!runtime && !analysisStatus) analysisStatus = '请先在 Hermes 主设置中配置模型';
  }
  return { ...view, analysisSources: sources, analysisStatus,
    analysisLabel: execution.mode === 'hermes' ? `Hermes · ${runtime?.model || '跟随主设置'}`
      : `${NATIVE_CANVAS_AGENT_NAMES[execution.agent]} · 原生直连${execution.model ? ` · ${execution.model}` : ''}` };
}

export async function saveMusicAnalysisSelection(input: Partial<MusicSettingsUpdate>): Promise<MusicSettingsView> {
  if (!input || typeof input !== 'object') throw new Error('音乐执行方式无效');
  const next = { ...readMusicSettings() };
  if (input.analysisExecution !== undefined) {
    const value = input.analysisExecution;
    if (value?.mode !== 'hermes' && !(value?.mode === 'native' && isNativeCanvasAgent(value.agent))) throw new Error('音乐执行方式无效');
    if (value.mode === 'native' && [value.model, value.reasoningEffort].some(text => text !== undefined && (typeof text !== 'string' || text.length > 256 || text.includes('\0')))) throw new Error('原生模型设置无效');
    next.analysisExecution = musicExecutionSelection({ analysisExecution: value });
  }
  if (input.musicModel !== undefined) next.musicModel = input.musicModel;
  // Legacy API settings and encrypted keys are retained; this selector cannot rewrite them.
  await saveMusicSettings(next);
  return musicAnalysisSettingsView();
}

export type MusicAnalysisRuntime = { execution: MusicExecution; model: string; selection: { source: string; model: string; label: string } };
/** Capture once per task. Native runs never resolve a catalog endpoint or start a text API bridge. */
export async function musicAnalysisCredentials(): Promise<MusicAnalysisRuntime> {
  const execution = musicExecutionSelection(readMusicSettings());
  if (execution.mode === 'hermes') {
    const runtime = resolveGeneralApiRuntime();
    if (!runtime) throw new Error('请先在 Hermes 主设置中配置模型');
    return { execution, model: runtime.model, selection: { source: 'hermes', model: runtime.model, label: 'Hermes' } };
  }
  const status = await inventory(false, execution.agent);
  if (!status.installed || !status.loggedIn) throw new Error(status.message || '请在主设置中安装并登录原生工具');
  const model = execution.model ? status.models.find(item => item.id === execution.model) : status.models.find(item => item.isDefault);
  if (execution.model && !model) throw new Error('选定模型不在原生工具的模型列表中，请刷新后重新选择');
  if (execution.reasoningEffort && model) assertNativeReasoning(model, execution.reasoningEffort);
  const captured = { ...execution, model: model?.id || execution.model,
    reasoningEffort: execution.reasoningEffort || model?.defaultReasoningEffort };
  return { execution: captured, model: captured.model || 'default', selection: { source: execution.agent,
    model: captured.model || 'default', label: NATIVE_CANVAS_AGENT_NAMES[execution.agent] } };
}
