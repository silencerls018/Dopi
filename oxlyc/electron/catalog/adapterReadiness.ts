import type { Mapping, Model } from './types';

/** Configuration readiness is independent from a paid live verification. */
export function assertAdapterExecutionReady(model: Model, mapping: Mapping | null, customCall: string): void {
  if (model.kind === 'text' || customCall || mapping) return;
  if (model.vendorKey === 'runninghub') throw new Error('RunningHub 模型接口未配置：请在模型接入中刷新模型，并重新选择生成方式。此操作未提交生成任务。');
  if ((model.meta as Record<string, unknown> | undefined)?.adapter) throw new Error('模型调用协议尚未配置完整，请在模型接入中重新扫描并添加。此操作未提交生成任务。');
}
