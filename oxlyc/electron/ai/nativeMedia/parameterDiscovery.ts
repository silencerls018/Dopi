import { sourceText } from '../../i18n/uiText'
import fs from 'node:fs/promises';
import path from 'node:path';
import type { NativeMediaModel, NativeMediaParameter, NativeMediaProvider } from './contract';
import type { QoderAgentEntry } from '../qoderAgent/workerLaunch';

type Schema = { sizes?: string[]; ratios?: string[]; transparent?: boolean };
const cached = new Map<string, { stamp: string; schema: Schema }>();
const options = (values: string[]) => values.map(value => ({ value, label: value }));
const select = (nativeKey: string, label: string, values: string[], defaultValue = ''): NativeMediaParameter => ({
  key: `native_${nativeKey}`, nativeKey, label, type: 'select', options: [...(!defaultValue ? [{ value: '', label: sourceText('nativeDefault') }] : []), ...options(values)], defaultValue,
});

/** Inspect only installed tool definitions. Never execute/eval bundled source or infer from a reasoning model name. */
export function parseNativeImageSchema(provider: NativeMediaProvider, source: Buffer | string): Schema {
  const excerpt = (anchor: string, length: number) => {
    const index = source.indexOf(anchor); return index < 0 ? '' : Buffer.isBuffer(source)
      ? (source as Buffer).subarray(index, index + length).toString('utf8') : (source as string).slice(index, index + length);
  };
  if (provider === 'qoder') {
    const schema = excerpt('ImageGen:{', 12000).split('VideoGen:')[0];
    const values = schema.match(/enum:\s*(\["\d+x\d+"[^\]]*\])/);
    try { const sizes = values ? JSON.parse(values[1]) : []; return sizes.length && sizes.every((s: unknown) => typeof s === 'string' && /^\d+x\d+$/.test(s)) ? { sizes } : {}; } catch { return {}; }
  }
  if (provider === 'antigravity') {
    const full = excerpt('Optional aspect ratio for the generated image. Supported values:', 500);
    if (!full.includes('Default is')) return {};
    const description = full.split('Default is')[0];
    const ratios = description.match(/\d+:\d+/g); return ratios?.length ? { ratios: [...new Set(ratios)] } : {};
  }
  const schema = excerpt('struct ImagegenArgs', 10000);
  return schema.includes('transparent_background') && schema.includes('referenced_image_paths') ? { transparent: true } : {};
}

async function readInstalledSchema(provider: NativeMediaProvider, file: string): Promise<Schema> {
  if (provider !== 'codex' && provider !== 'antigravity') return parseNativeImageSchema(provider, await fs.readFile(file));
  // Native executables can exceed 300 MB. Scan bounded buffers instead of keeping whole binaries in Electron's heap.
  const handle = await fs.open(file, 'r'), buffer = Buffer.alloc(1024 * 1024);
  let carry = Buffer.alloc(0);
  try {
    for (;;) {
      const { bytesRead } = await handle.read(buffer, 0, buffer.length, null);
      if (!bytesRead) return {};
      const chunk = Buffer.concat([carry, buffer.subarray(0, bytesRead)]), schema = parseNativeImageSchema(provider, chunk);
      if (Object.keys(schema).length) return schema;
      carry = Buffer.from(chunk.subarray(Math.max(0, chunk.length - 16384)));
    }
  } finally { await handle.close(); }
}

async function installedSchema(provider: NativeMediaProvider, entry: QoderAgentEntry | null): Promise<{ schema: Schema; source: string }> {
  if (!entry || provider === 'workbuddy') return { schema: {}, source: '' };
  const candidates = [entry.runtimeScript || entry.hostExe];
  for (const file of [...new Set(candidates)]) {
    try {
      const stat = await fs.stat(file), stamp = `${stat.size}:${stat.mtimeMs}`, key = `${provider}:${file}`;
      let value = cached.get(key);
      if (!value || value.stamp !== stamp) {
        value = { stamp, schema: await readInstalledSchema(provider, file) }; cached.set(key, value);
      }
      if (Object.keys(value.schema).length) return { schema: value.schema, source: `${path.basename(file)} (${stamp})` };
    } catch { /* An unrecognized/new runtime gets no speculative controls. */ }
  }
  return { schema: {}, source: '' };
}

export function applyNativeImageSchema(provider: NativeMediaProvider, model: NativeMediaModel, schema: Schema, source: string): NativeMediaModel {
  const parameters: NonNullable<NativeMediaModel['parameters']> = {};
  for (const mode of model.modes) {
    const controls: NativeMediaParameter[] = [];
    if (provider === 'qoder' && schema.sizes?.length) controls.push(select('size', '分辨率', schema.sizes));
    if (provider === 'antigravity' && schema.ratios?.length) controls.push(select('AspectRatio', '画幅比例', schema.ratios, '1:1'));
    if (provider === 'codex' && schema.transparent) controls.push({ key: 'native_transparent_background', nativeKey: 'transparent_background', label: sourceText('background'), type: 'select',
      options: [{ value: '', label: sourceText('nativeDefault') }, { value: false, label: sourceText('opaque') }, { value: true, label: sourceText('transparent') }], defaultValue: '' });
    parameters[mode] = controls;
  }
  const parameterNotice = provider === 'workbuddy' ? '官方 CLI 负责媒体生成；公开接口未提供各模型的尺寸、画质参数表，暂使用原生默认值。可在提示词中描述需求，最终支持范围由服务决定。' : !source ? '尚未识别当前客户端的原生参数定义，请更新能力检测后重试。'
    : provider === 'qoder' ? '原生工具支持尺寸选择，不提供独立画质档位。平台返回像素尺寸可能不符；本程序会核验并报错，原图仍会保留。'
      : provider === 'codex' ? '原生账号工具支持透明背景；分辨率、画质由平台决定。'
        : provider === 'antigravity' ? '原生工具支持画幅比例；不提供独立分辨率或画质档位。'
          : '参数随生图模型变化；混元不接收画质档位。分辨率可选常用值或输入宽x高，具体范围由原生服务校验。';
  return { ...model, parameters, parameterNotice, parameterSource: source, maxReferences: provider === 'codex' ? 10 : provider === 'qoder' ? 0 : 3 };
}

export async function nativeImageParameters(provider: NativeMediaProvider, models: NativeMediaModel[], entry: QoderAgentEntry | null): Promise<NativeMediaModel[]> {
  const { schema, source } = await installedSchema(provider, entry);
  return models.map(model => applyNativeImageSchema(provider, model, schema, source));
}
