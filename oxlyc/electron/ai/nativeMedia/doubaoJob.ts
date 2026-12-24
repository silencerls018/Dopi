import fs from 'node:fs/promises';
import path from 'node:path';
import { createHash, randomUUID } from 'node:crypto';
import { setImmediate as yieldToHost } from 'node:timers/promises';
import type { DoubaoMediaInput, DoubaoMediaReceipt, DoubaoResumeOptions } from '../doubaoAgent/media';
import { probeMediaMetadata } from '../../export/mediaProbe';
import { nativeMediaVendorKey } from './contract';
import { matchesNativeAspect, validateNativeImageDimensions, verifyNativeJobImage } from './imageOutput';
import { doubaoRatios } from './doubaoModels';
import type { NativeParameterValues } from './parameters';
import type { MediaWorkerResult } from './worker';

export type DoubaoAspectMismatch = {
  requestedAspectRatio: string; actualAspectRatio: string; actualWidth: number; actualHeight: number;
};

// A verified Seedream request can produce a different framing. Keep its original
// bytes, but still require a decodable image and the requested transparency.
export async function inspectDoubaoImage(file: string, parameters: NativeParameterValues): Promise<DoubaoAspectMismatch | undefined> {
  const requested = parameters.aspect_ratio;
  if (typeof requested !== 'string' || requested === 'auto' || !doubaoRatios.image.includes(requested)) {
    await verifyNativeJobImage(file, parameters);
    return;
  }
  const size = await verifyNativeJobImage(file, { ...parameters, aspect_ratio: 'auto' });
  if (!size || matchesNativeAspect(size.width, size.height, requested)) return;
  const actual = doubaoRatios.image.find(ratio => ratio !== 'auto' && matchesNativeAspect(size.width, size.height, ratio));
  return { requestedAspectRatio: requested, actualAspectRatio: actual ?? `${size.width}:${size.height}`,
    actualWidth: size.width, actualHeight: size.height };
}

export type DoubaoDownload = { name: string; sha256: string; referenceMismatch?: true };

// Video downloads can be hundreds of MB. Hash the existing buffer without
// making another copy or holding up the desktop for the entire file.
export async function doubaoDigest(bytes: Buffer) {
  const hash = createHash('sha256'), step = 8 * 1024 * 1024;
  for (let i = 0; i < bytes.length; i += step) {
    if (i) await yieldToHost();
    hash.update(bytes.subarray(i, i + step));
  }
  return hash.digest('hex');
}

export async function verifyDoubaoVideo(file: string, parameters: NativeParameterValues) {
  const video = await probeMediaMetadata(file).catch(() => null);
  if (video?.kind !== 'video' || !video.width || !video.height || !video.durationSeconds)
    throw Object.assign(new Error('豆包视频已下载，暂时无法核验。请重新拉取原任务，勿重复提交。'), { code: 'DOUBAO_MEDIA_PENDING' });
  if (typeof parameters.duration === 'number' && Math.abs(video.durationSeconds - parameters.duration) > 0.5)
    throw new Error(`豆包返回视频时长 ${video.durationSeconds}s，与所选 ${parameters.duration}s 不一致，请勿重复提交。原视频：${file}`);
  validateNativeImageDimensions(video.width, video.height, parameters);
}

export async function runDoubaoMediaJob(input: {
  workDir: string; onDownloaded: (download: DoubaoDownload, conversationId: string, actualModel?: string) => void;
} & (Omit<DoubaoMediaInput, 'previousTurn'> & { projectId: string }
  | Pick<DoubaoMediaInput, 'kind' | 'signal' | 'parameters' | 'onProgress' | 'onConversationMode'> &
    DoubaoResumeOptions & { resume: DoubaoMediaReceipt })): Promise<MediaWorkerResult> {
  const { runDoubaoMedia, retrieveDoubaoMedia } = await import('../doubaoAgent/media');
  const { kind, workDir, parameters, onDownloaded, ...operation } = input;
  const { bytes, extension, conversationId, actualModel, referenceMismatch } = 'resume' in operation
    ? await retrieveDoubaoMedia({ kind, signal: operation.signal, onProgress: operation.onProgress,
      onConversationMode: operation.onConversationMode, confirmationToken: operation.confirmationToken,
      onConfirmation: operation.onConfirmation, onRecovered: operation.onRecovered }, operation.resume)
    : await runDoubaoMedia({ ...operation, kind, parameters });
  // Only the checkpoint names an importable download. A crash before it is
  // saved leaves an unreferenced file, never a partial result or a name collision.
  const name = `doubao-${randomUUID()}${extension}`;
  try {
    await fs.writeFile(path.join(workDir, 'output', name), bytes, { flag: 'wx', mode: 0o600 });
    onDownloaded({ name, sha256: await doubaoDigest(bytes), ...(referenceMismatch ? { referenceMismatch: true } : {}) },
      conversationId, actualModel);
  } catch (cause) {
    throw Object.assign(new Error('豆包生成结果暂时无法保存。请检查磁盘空间和文件权限后重新拉取原任务，勿重复提交。', { cause }),
      { code: 'DOUBAO_MEDIA_PENDING' });
  }
  return { sessionId: conversationId, toolNames: [nativeMediaVendorKey('doubao', kind)], toolOutput: '', text: '' };
}
