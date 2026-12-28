import type { NativeMediaKind, NativeMediaParameter } from './contract';
import { isRequestedImageRatio, parseImagePixelSize, portraitPixelSize } from '../../shared/imagePortraitRatios';
import { nativeCanvasParameterValue } from '../../shared/nativeMediaParameters';

export type NativeParameterValues = Record<string, string | number | boolean>;

/** A pixel-only menu can request the same two extra sizes computed by the canvas. */
function requestedImageOption(control: NativeMediaParameter, value: unknown): boolean {
  if (control.nativeKey === 'aspect_ratio' || control.nativeKey === 'AspectRatio') return isRequestedImageRatio(value);
  if (control.nativeKey !== 'size' || control.key !== 'native_size') return false;
  const ratio = parseImagePixelSize(value)?.ratio;
  if (!isRequestedImageRatio(ratio)) return false;
  const sizes = control.options.map(option => parseImagePixelSize(option.value));
  if (sizes.some(size => size?.ratio === ratio)) return false;
  const base = parseImagePixelSize(control.defaultValue) ?? sizes.find(Boolean);
  return !!base && portraitPixelSize(ratio, base.pixels) === value;
}

/** Validate against the current native schema, not potentially stale renderer metadata. */
export function nativeParameterValues(
  controls: NativeMediaParameter[], params: Record<string, unknown> = {}, kind?: NativeMediaKind,
): NativeParameterValues {
  const result: NativeParameterValues = {};
  for (const key of Object.keys(params)) {
    if (key.startsWith('native_') && !controls.some(control => control.key === key) && params[key] !== '' && params[key] != null)
      throw new Error(`当前原生模型不支持参数 ${key}，请刷新并重新选择模型`);
  }
  for (const control of controls) {
    const value = nativeCanvasParameterValue(control.key, params) ?? control.defaultValue;
    if (value === '' || value == null) continue; // Omitted means the native default, including optional booleans.
    if (control.type === 'select' && !control.options.some(option => option.value === value)
      && !(kind === 'image' && requestedImageOption(control, value)))
      throw new Error(`${control.label}不是当前原生工具支持的选项`);
    if (control.type === 'number' && (typeof value !== 'number' || !Number.isFinite(value)
      || (control.min != null && value < control.min) || (control.max != null && value > control.max)))
      throw new Error(`${control.label}超出原生工具支持范围`);
    if (control.type === 'boolean' && typeof value !== 'boolean') throw new Error(`${control.label}必须是布尔值`);
    if (control.type === 'text' && typeof value !== 'string') throw new Error(`${control.label}必须是文本`);
    if (control.nativeKey === 'size' && !/^\d{2,5}x\d{2,5}$/.test(String(value))) throw new Error('分辨率格式应为宽x高，例如 1024x1024');
    if (control.nativeKey === 'footnote' && [...String(value)].length > 16) throw new Error('原生水印最多 16 个字符');
    if (!['string', 'number', 'boolean'].includes(typeof value)) throw new Error(`${control.label}参数无效`);
    result[control.nativeKey] = value as string | number | boolean;
  }
  return result;
}

export function nativeParameterInstruction(values: NativeParameterValues = {}): string {
  if (!Object.keys(values).length) return '';
  return `\nRequired native generation tool arguments (exact field names and JSON types): ${JSON.stringify(values)}.\nPass every field directly to the native image tool (inside DeferExecuteTool.params when deferred). Do not merely describe these settings in the prompt. Do not replace them with reasoning effort, post-processing, resizing or another model. If a field is unsupported, stop and report the error.\n`;
}

export function unwrapNativeToolInput(input: unknown): Record<string, unknown> {
  if (typeof input === 'string') { try { return unwrapNativeToolInput(JSON.parse(input)); } catch { return {}; } }
  if (!input || typeof input !== 'object' || Array.isArray(input)) return {};
  const value = input as Record<string, unknown>;
  return value.toolName ? unwrapNativeToolInput(value.params ?? value.arguments ?? value.parameters ?? value.input) : value;
}

export function nativeParameterMismatch(expected: NativeParameterValues = {}, rawInput: unknown): string {
  const actual = unwrapNativeToolInput(rawInput);
  const mismatch = Object.entries(expected).filter(([key, value]) => actual[key] !== value).map(([key]) => key);
  return mismatch.length ? `原生工具未按所选参数执行：${mismatch.join('、')}。本次结果不会标记为成功；请检查原生任务，避免重复计费。` : '';
}
