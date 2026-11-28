import type { Mapping } from '../catalog/types';
import type { JsonRecord } from '../jsonUtils';

/** Validate the actual query contract, including custom metadata keys used by other providers. */
export function taskContinuationError(mapping: Mapping | null | undefined, providerMeta: JsonRecord | undefined): string | undefined {
  if (!mapping?.query) return '服务商已响应，但此模型没有任务查询配置。请补齐配置后找回原任务，避免重复生成。';
  for (const match of JSON.stringify(mapping.query).matchAll(/\{\{\s*providerMeta\.([\w.]+)\s*\}\}/g)) {
    const value = match[1].split('.').reduce<unknown>((current, key) => current && typeof current === 'object' ? (current as JsonRecord)[key] : undefined, providerMeta);
    if (value === undefined || value === null || value === '') return '服务商响应中缺少查询所需的任务编号或信息（' + match[1] + '）。请检查原任务，避免重复生成。';
  }
  return undefined;
}
