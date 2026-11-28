import { isNativeCanvasAgent, type NativeCanvasAgent } from '../shared/nativeCanvas';
import type { MusicExecution, MusicSettings } from './musicContract';

const legacyAgents: Record<string, NativeCanvasAgent> = {
  'codex-agent': 'codex', 'workbuddy-agent': 'workbuddy', 'qoder-agent': 'qoder',
  'antigravity-agent': 'gemini', 'doubao-agent': 'doubao', 'trae-agent': 'trae', 'minimax-agent': 'minimax',
};
/** Read-time migration: retain all old API fields and secrets for rollback/export. */
export function musicExecutionSelection(settings: Partial<MusicSettings>): MusicExecution {
  const value = settings.analysisExecution;
  if (value?.mode === 'hermes') return { mode: 'hermes' };
  if (value?.mode === 'native' && isNativeCanvasAgent(value.agent)) return {
    mode: 'native', agent: value.agent,
    ...(typeof value.model === 'string' && value.model.trim() ? { model: value.model.trim() } : {}),
    ...(typeof value.reasoningEffort === 'string' && value.reasoningEffort.trim() ? { reasoningEffort: value.reasoningEffort.trim() } : {}),
  };
  const agent = settings.analysisApiMode === 'catalog' && legacyAgents[settings.analysisSource?.vendorKey || ''];
  return agent ? { mode: 'native', agent, ...(settings.analysisSource?.nativeModel ? { model: settings.analysisSource.nativeModel } : {}) } : { mode: 'hermes' };
}
