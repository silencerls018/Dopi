import fs from 'node:fs/promises';
import path from 'node:path';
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

export async function runDoubaoMediaJob(input: {
  workDir: string; onVerified: (conversationId: string, actualModel?: string) => void;
} & (Omit<DoubaoMediaInput, 'previousTurn'> & { projectId: string }
  | Pick<DoubaoMediaInput, 'kind' | 'signal' | 'parameters' | 'onProgress' | 'onConversationMode'> &
    DoubaoResumeOptions & { resume: DoubaoMediaReceipt })): Promise<MediaWorkerResult> {
  const { runDoubaoMedia, retrieveDoubaoMedia } = await import('../doubaoAgent/media');
  const { kind, workDir, parameters, onVerified, ...operation } = input;
  const { bytes, extension, conversationId, actualModel } = 'resume' in operation
    ? await retrieveDoubaoMedia({ kind, signal: operation.signal, onProgress: operation.onProgress,
      onConversationMode: operation.onConversationMode, confirmationToken: operation.confirmationToken,
      onConfirmation: operation.onConfirmation }, operation.resume)
    : await runDoubaoMedia({ ...operation, kind, parameters });
  // Only a complete file may enter the native job's recoverable output directory.
  const name = 'doubao' + extension;
  const staged = path.join(workDir, name);
  await fs.writeFile(staged, bytes, { flag: 'wx', mode: 0o600 });
  if (kind === 'video') {
    const video = await probeMediaMetadata(staged).catch(() => null);
    if (video?.kind !== 'video' || !video.width || !video.height || !video.durationSeconds)
      throw new Error(`豆包视频无法解码，已保留原始文件，请勿重复提交。原视频：${staged}`);
    if (typeof parameters.duration === 'number' && Math.abs(video.durationSeconds - parameters.duration) > 0.5)
      throw new Error(`豆包返回视频时长 ${video.durationSeconds}s，与所选 ${parameters.duration}s 不一致，请勿重复提交。原视频：${staged}`);
    validateNativeImageDimensions(video.width, video.height, parameters);
  }
  // The bridge returns only after verifying the selected controls and matching the result to this conversation.
  onVerified(conversationId, actualModel);
  await fs.rename(staged, path.join(workDir, 'output', name));
  return { sessionId: conversationId, toolNames: [nativeMediaVendorKey('doubao', kind)], toolOutput: '', text: '' };
}
