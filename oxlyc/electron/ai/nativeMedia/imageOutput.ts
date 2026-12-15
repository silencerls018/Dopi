import { nativeImage } from 'electron';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { resolveFfmpegPath } from '../../export/ffmpegPath';
import type { NativeParameterValues } from './parameters';

export function matchesNativeAspect(width: number, height: number, ratio: string): boolean {
  const [w, h] = ratio.split(':').map(Number);
  // Native models round dimensions to image-token blocks (e.g. 1376x768 for 16:9).
  return width > 0 && height > 0 && w > 0 && h > 0 && Math.abs(width / height / (w / h) - 1) <= 0.02;
}

export function validateNativeImageDimensions(width: number, height: number, values: NativeParameterValues): void {
  if (typeof values.size === 'string') {
    const [expectedWidth, expectedHeight] = values.size.split('x').map(Number);
    if (width !== expectedWidth || height !== expectedHeight) throw new Error(`原生输出为 ${width}x${height}，与所选分辨率 ${values.size} 不一致；已保留原始结果，请勿重复提交。`);
  }
  const ratio = values.AspectRatio ?? values.aspect_ratio;
  if (typeof ratio === 'string' && ratio !== 'auto' && !matchesNativeAspect(width, height, ratio))
    throw new Error(`原生输出为 ${width}x${height}，与所选画幅 ${ratio} 不一致；已保留原始结果，请勿重复提交。`);
}

/** Electron nativeImage cannot decode WebP. Decode a single frame in memory for
 * validation, preserving the original WebP bytes and alpha in the project. */
export async function verifyNativeJobImage(file: string, values: NativeParameterValues = {}) {
  if (!/\.webp$/i.test(file) || !Object.keys(values).length) return verifyNativeImageOutput(file, values);
  const binary = resolveFfmpegPath();
  if (!binary) throw new Error('缺少用于核验 WebP 图片的 FFmpeg，请在原平台中查看任务。');
  const { stdout } = await promisify(execFile)(binary, [
    '-nostdin', '-v', 'error', '-protocol_whitelist', 'file,pipe', '-f', 'image2', '-pattern_type', 'none', '-i', file,
    '-frames:v', '1', '-threads', '2', '-f', 'image2pipe', '-vcodec', 'png', 'pipe:1',
  ], { encoding: 'buffer', timeout: 30_000, windowsHide: true, maxBuffer: 128 * 1024 * 1024 });
  return verifyNativeImageOutput(file, values, stdout);
}

export function verifyNativeImageOutput(file: string, values: NativeParameterValues = {}, decoded?: Buffer) {
  if (!Object.keys(values).length) return;
  const image = decoded ? nativeImage.createFromBuffer(decoded) : nativeImage.createFromPath(file);
  if (image.isEmpty()) throw new Error('原生图片无法解码，无法核对所选参数');
  const { width, height } = image.getSize();
  if (!(width > 0 && height > 0)) throw new Error('原生图片尺寸无效，无法核对所选参数');
  try { validateNativeImageDimensions(width, height, values); }
  catch (error) { throw new Error(`${error instanceof Error ? error.message : String(error)} 原图：${file}`, { cause: error }); }
  const expectedTransparency = values.background === 'transparent' ? true : values.transparent_background;
  if (typeof expectedTransparency === 'boolean') {
    const pixels = image.toBitmap();
    let transparent = false;
    for (let i = 3; i < pixels.length; i += 4) if (pixels[i] < 255) { transparent = true; break; }
    if (transparent !== expectedTransparency) throw new Error('原生图片透明通道与所选背景不一致；已保留原始结果，请勿重复提交。');
  }
  return { width, height };
}
