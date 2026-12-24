import fs from 'node:fs';
import { randomUUID } from 'node:crypto';
import { nativeRuntimes } from '../ai/nativeCanvas/runtimes';
import { withNativeAccountTask } from '../ai/nativeCanvas/usage';
import type { NativeCanvasEvent } from '../ai/nativeCanvas/runtime';
import type { MusicAnalysisRuntime } from './musicAnalysisModels';

export const MUSIC_ANALYSIS_INSTRUCTIONS = '你是音乐工作台的音乐分析助手。执行本条消息中实际提供的音乐规则，按指定结构返回完整 JSON 正文。剧本保持原样；只分析音乐。不要调用画布、剧组、生成或账号管理工具，不要自行读取工作目录以外的文件。所有必要规则和任务数据已经包含在消息内，无需调研无关资料或执行命令。候选音频没有提供时，只能评价元数据，不能声称已试听。';

/** Transport reuse only: a fresh music session cannot inherit a canvas or an earlier search. */
export async function runMusicNativeAnalysis(runtime: MusicAnalysisRuntime, prompt: string, options: {
  root: string; signal: AbortSignal; onEvent(event: NativeCanvasEvent): void;
}) {
  if (runtime.execution.mode !== 'native') throw new Error('原生音乐执行方式无效');
  fs.mkdirSync(options.root, { recursive: true });
  const execution = runtime.execution;
  return withNativeAccountTask(execution.agent, () => nativeRuntimes[execution.agent]({ agent: execution.agent, scope: 'music',
    projectRoot: options.root, projectId: 'music-workbench', canvasId: 'music-analysis', threadId: randomUUID(),
    message: prompt, model: execution.model, reasoningEffort: execution.reasoningEffort, skills: [],
    signal: options.signal, onEvent: options.onEvent,
    onApproval: async () => false,
    execution: { instructions: MUSIC_ANALYSIS_INSTRUCTIONS, beginTurn: () => () => {},
      mcpClient: { listTools: async () => [], callTool: async () => { throw new Error('音乐分析未授权画布或生成操作'); } } },
  }));
}
