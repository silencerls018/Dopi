import { execFile } from 'node:child_process';
import { createHash } from 'node:crypto';
import fs from 'node:fs/promises';
import { promisify } from 'node:util';
import { absolutePathFromLocalAssetUrl } from '../../assets/localAssetFile';
import { sniffMediaContentType } from '../../assets/sniffMediaContentType';
import { ensureExecutable } from '../../export/ensureExecutable';
import { probeMediaMetadata, type RunProbeProcess } from '../../export/mediaProbe';
import type { DoubaoReferenceClip } from '../doubaoAgent/media';
import type { NativeReferenceLimits } from './contract';
import type { DoubaoReferenceUrls } from './doubaoReferences';

export const referenceDigest = (bytes: Buffer) => createHash('sha256').update(bytes).digest('hex');

// A video task may queue behind another one for minutes. Retain only an
// immutable identity for each local file, never thirty base64 images at once.
export function verifiedReferenceFile(url: string, projectId: string, validated: Buffer) {
  const sha256 = referenceDigest(validated), size = validated.length;
  const readBase64 = async () => {
    const file = absolutePathFromLocalAssetUrl(url, projectId);
    const changed = '豆包参考素材在排队期间已改变，请重新检查素材。';
    if (!file || (await fs.stat(file)).size !== size) throw new Error(changed);
    const bytes = await fs.readFile(file);
    if (referenceDigest(bytes) !== sha256) throw new Error(changed);
    return bytes.toString('base64');
  };
  return { sha256, readBase64 };
}

// The application ships ffprobe. Limit the demuxers to standalone media and
// disable network protocols even if a project contains a disguised playlist.
const probeLocalFile: RunProbeProcess = async (command, args) => {
  ensureExecutable(command);
  const { stdout, stderr } = await promisify(execFile)(command, [
    '-protocol_whitelist', 'file', '-format_whitelist', 'mov,mp3,wav,aac', ...args,
  ], { windowsHide: true, timeout: 15_000, maxBuffer: 1024 * 1024, encoding: 'utf8' });
  return { code: 0, stdout, stderr };
};

async function clip(url: string, projectId: string, kind: 'video' | 'audio'): Promise<DoubaoReferenceClip> {
  const title = kind === 'audio' ? '音频' : '视频';
  const file = absolutePathFromLocalAssetUrl(url, projectId);
  if (!file) throw new Error(`豆包参考${title}无法读取，请将素材导入当前项目。`);
  const limit = kind === 'audio' ? 20 : 64;
  const stat = await fs.stat(file);
  if (stat.size > limit * 1024 * 1024) throw new Error(`豆包单段参考${title}不能超过 ${limit} MB，请压缩后重试。`);
  const metadata = await probeMediaMetadata(file, { runProcess: probeLocalFile }).catch(() => null);
  if (!metadata || metadata.kind !== kind || !metadata.durationSeconds || !Number.isFinite(metadata.durationSeconds)
      || metadata.durationSeconds <= 0) throw new Error(`无法识别豆包参考${title}的格式或时长，请检查文件。`);
  const bytes = await fs.readFile(file);
  if (stat.size !== bytes.length || stat.mtimeMs !== (await fs.stat(file)).mtimeMs)
    throw new Error('豆包参考素材在读取期间已改变，请重新选择素材。');
  const type = sniffMediaContentType(bytes.subarray(0, 64));
  const { width, height, durationSeconds } = metadata;
  const verified = verifiedReferenceFile(url, projectId, bytes);
  if (kind === 'video') {
    if (!width || !height || (type !== 'video/mp4' && type !== 'video/quicktime'))
      throw new Error('豆包参考视频仅支持 MP4 或 MOV 文件。');
    return { mimeType: type, width, height, durationSeconds, ...verified };
  }
  const format = metadata.formatName?.split(',')[0];
  const mimeType = format === 'mp3' ? 'audio/mpeg' : format === 'wav' ? 'audio/wav'
    : format === 'aac' ? 'audio/aac' : type === 'video/mp4' ? 'audio/mp4' : undefined;
  if (!mimeType || !metadata.hasAudio) throw new Error('豆包参考音频仅支持 MP3、WAV、AAC 或 M4A 文件。');
  return { mimeType, durationSeconds, ...verified };
}

/** Check all durations before handing the first file to the desktop. */
export async function readDoubaoReferenceClips(urls: DoubaoReferenceUrls, projectId: string, limits: NativeReferenceLimits) {
  const referenceVideos: DoubaoReferenceClip[] = [], referenceAudios: DoubaoReferenceClip[] = [];
  const check = (seconds: number, max: number | undefined, label: string) => {
    if (max && seconds > max) throw new Error(`当前豆包模型的参考${label}总时长不能超过 ${max} 秒。`);
  };
  let videos = 0, audios = 0;
  for (const url of urls.videos) {
    const item = await clip(url, projectId, 'video');
    referenceVideos.push(item);
    videos += item.durationSeconds;
    check(videos, limits.maxVideoSeconds, '视频');
    check(videos, limits.maxMediaSeconds, '音视频');
  }
  for (const url of urls.audios) {
    const item = await clip(url, projectId, 'audio');
    referenceAudios.push(item);
    audios += item.durationSeconds;
    check(audios, limits.maxAudioSeconds, '音频');
    check(videos + audios, limits.maxMediaSeconds, '音视频');
  }
  return { ...(referenceVideos.length ? { referenceVideos } : {}), ...(referenceAudios.length ? { referenceAudios } : {}) };
}
