import type { HttpOperation, Mapping, Model, Vendor } from './types';
import { isDoubaoMediaVendor } from '../ai/nativeMedia/contract';
import { defaultMediaModes } from './nativeMediaCatalog';

export function isDoubaoMediaOperation(vendorKey: string, operation: HttpOperation | undefined, action: 'create' | 'query_result'): boolean {
  const process = operation?.process;
  return isDoubaoMediaVendor(vendorKey) && operation?.method === 'PROCESS' && process?.parser === 'native-media' && process.args?.[0] === action
    && process.args[1] === 'doubao' && vendorKey === `doubao-native-${process.args[2]}`;
}

/** Configuration readiness is independent from a paid live verification. */
export function assertAdapterExecutionReady(model: Model, mapping: Mapping | null, customCall: string, vendor?: Vendor): void {
  if (vendor?.elevenCli && (mapping?.taskKind !== 'text_to_audio' || customCall || mapping.create?.process || mapping.create?.audioResponse !== 'elevenlabs'))
    throw new Error('ElevenLabs CLI 仅支持官方音频调用，请刷新模型后重试。');
  if (isDoubaoMediaVendor(model.vendorKey)) {
    if (customCall || !mapping || (model.kind !== 'image' && model.kind !== 'video') || model.vendorKey !== `doubao-native-${model.kind}`
      || !defaultMediaModes('doubao', model.kind).some(mode => mode === mapping.taskKind)
      || !isDoubaoMediaOperation(model.vendorKey, mapping.create, 'create') || !isDoubaoMediaOperation(model.vendorKey, mapping.query, 'query_result'))
      throw new Error('豆包桌面端的生成或查询配置不可用，请检查所选模式或刷新媒体能力后重试。');
  }
  if (model.kind === 'text' || customCall || mapping) return;
  if (model.vendorKey === 'runninghub') throw new Error('RunningHub 模型接口未配置：请在模型接入中刷新模型，并重新选择生成方式。此操作未提交生成任务。');
  if ((model.meta as Record<string, unknown> | undefined)?.adapter) throw new Error('模型调用协议尚未配置完整，请在模型接入中重新扫描并添加。此操作未提交生成任务。');
}
