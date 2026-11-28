import { nativeImage } from 'electron';
import type { NativeParameterValues } from './parameters';

export function validateNativeImageDimensions(width: number, height: number, values: NativeParameterValues): void {
  if (typeof values.size === 'string') {
    const [expectedWidth, expectedHeight] = values.size.split('x').map(Number);
    if (width !== expectedWidth || height !== expectedHeight) throw new Error(`原生输出为 ${width}x${height}，与所选分辨率 ${values.size} 不一致；已保留原始结果，请勿重复提交。`);
  }
  if (typeof values.AspectRatio === 'string') {
    const [w, h] = values.AspectRatio.split(':').map(Number);
    // Native models round dimensions to image-token blocks (e.g. 1376x768 for 16:9).
    if (!width || !height || Math.abs(width / height / (w / h) - 1) > 0.02)
      throw new Error(`原生输出为 ${width}x${height}，与所选画幅 ${values.AspectRatio} 不一致；已保留原始结果，请勿重复提交。`);
  }
}

export function verifyNativeImageOutput(file: string, values: NativeParameterValues = {}): void {
  if (!Object.keys(values).length) return;
  const image = nativeImage.createFromPath(file);
  if (image.isEmpty()) throw new Error('原生图片无法解码，无法核对所选参数');
  const { width, height } = image.getSize();
  try { validateNativeImageDimensions(width, height, values); }
  catch (error) { throw new Error(`${error instanceof Error ? error.message : String(error)} 原图：${file}`); }
  if (typeof values.transparent_background === 'boolean') {
    const pixels = image.toBitmap();
    let transparent = false;
    for (let i = 3; i < pixels.length; i += 4) if (pixels[i] < 255) { transparent = true; break; }
    if (transparent !== values.transparent_background) throw new Error('原生图片透明通道与所选背景不一致；已保留原始结果，请勿重复提交。');
  }
}
