import { execFile } from 'node:child_process';
import { openAsBlob, promises as fs } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { promisify } from 'node:util';
import { parseDataUrl } from './assets/assetBytes';
import { absolutePathFromLocalAssetUrlAnyProject } from './assets/localAssetFile';
import { contentTypeFromExtension, extensionFromContentType } from './assets/mediaTypes';
import { ensureExecutable } from './export/ensureExecutable';
import { probeMediaMetadata, type RunProbeProcess } from './export/mediaProbe';
import { hardenedFetch } from './hardenedFetch';

// https://elevenlabs.io/docs/api-reference/music/video-to-music
const MAX_BYTES = 200 * 1024 * 1024;
const SIZE_ERROR = '视频配乐的所有视频合计不能超过 200 MB，请先压缩或裁剪。';

const probeVideo: RunProbeProcess = async (command, args) => {
  ensureExecutable(command);
  // Never follow playlists or network protocols inside an imported clip.
  const { stdout, stderr } = await promisify(execFile)(command, [
    '-protocol_whitelist', 'file', '-format_whitelist', 'mov,matroska,avi,ogg,mpeg,mpegts,asf,flv', ...args,
  ], { windowsHide: true, timeout: 15000, maxBuffer: 2 * 1024 * 1024, encoding: 'utf8' });
  return { code: 0, stdout, stderr };
};

async function videoSource(url: string, remaining: number, index: number) {
  const invalid = new Error(`无法读取第 ${index} 个视频或确认其时长，请检查文件或重新导入 MP4。`);
  const local = url.startsWith('oxlyc-local:') ? absolutePathFromLocalAssetUrlAnyProject(url) : null;
  if (remaining <= 0) throw new Error(SIZE_ERROR);
  let file: string, blob: Blob, temporary: string | undefined;
  try {
    if (local) {
      // Keep local assets disk-backed through the multipart upload.
      file = local;
      const type = contentTypeFromExtension(file);
      blob = await openAsBlob(file, { type: type?.startsWith('video/') ? type : 'application/octet-stream' }).catch(() => { throw invalid; });
    } else {
      if (url.startsWith('data:') && url.length > Math.ceil(remaining / 3) * 4 + 128) throw new Error(SIZE_ERROR);
      const media = url.startsWith('data:video/') ? parseDataUrl(url)
        : /^https?:\/\//i.test(url) ? await hardenedFetch(url, {
          timeoutMs: 120000, maxBytes: remaining, allowContentTypes: ['video/', 'application/octet-stream'],
        }).catch(error => {
          if (error instanceof Error && /Response (?:too large|exceeded)/.test(error.message)) throw new Error(SIZE_ERROR);
          throw invalid;
        }) : null;
      if (!media) throw invalid;
      if (media.bytes.length > remaining) throw new Error(SIZE_ERROR);
      blob = new Blob([media.bytes as Uint8Array<ArrayBuffer>], { type: media.contentType.split(';')[0] });
      temporary = await fs.mkdtemp(path.join(os.tmpdir(), 'dopi-video-music-'));
      file = path.join(temporary, 'clip');
      await fs.writeFile(file, media.bytes);
    }
    if (!blob.size) throw invalid;
    if (blob.size > remaining) throw new Error(SIZE_ERROR);
    const meta = await probeMediaMetadata(file, { runProcess: probeVideo }).catch(() => null);
    if (meta?.kind !== 'video' || !meta.durationSeconds || !Number.isFinite(meta.durationSeconds) || meta.durationSeconds <= 0) throw invalid;
    const extension = extensionFromContentType(blob.type) || (meta.formatName?.startsWith('matroska') ? 'mkv' : 'mp4');
    return { blob, name: `clip-${index}.${extension}`, seconds: meta.durationSeconds, hasAudio: meta.hasAudio };
  } finally {
    if (temporary) await fs.rm(temporary, { recursive: true, force: true });
  }
}

/** Validate the whole sequence before the caller sends a single billable request. */
export async function buildElevenVideoForm(urls: unknown, params: Record<string, unknown>, prompt: string, modelId: string): Promise<FormData & { durationMs: number }> {
  if (!Array.isArray(urls) || !urls.length || urls.length > 10 || urls.some(value => typeof value !== 'string' || !value.trim()))
    throw new Error('视频配乐需要连接或上传 1–10 个视频。');
  const description = prompt.trim();
  if (description.length > 4100) throw new Error('视频配乐描述最多 4100 字。');
  const tags = String(params.video_tags ?? '').split(/[,，、;；\n]+/).map(tag => tag.trim()).filter(Boolean);
  if (tags.length > 10) throw new Error('视频配乐最多可填写 10 个风格标签。');
  const form = new FormData();
  form.set('model_id', modelId);
  if (description) form.set('description', description);
  for (const tag of tags) form.append('tags', tag);
  for (const key of ['add_sfx', 'separate_tracks', 'use_audio_as_reference']) form.set(key, String(params[key] === true));
  let remaining = MAX_BYTES, seconds = 0, hasAudio = false;
  for (const [index, url] of urls.entries()) {
    const clip = await videoSource(url.trim(), remaining, index + 1);
    seconds += clip.seconds;
    if (seconds > 600 + 1e-9) throw new Error('视频配乐的所有视频总时长不能超过 10 分钟，请先裁剪。');
    remaining -= clip.blob.size;
    hasAudio ||= clip.hasAudio;
    form.append('videos', clip.blob, clip.name);
  }
  if (params.use_audio_as_reference === true && !hasAudio) throw new Error('这些视频都没有音轨，请关闭原声参考或选择带声音的视频。');
  return Object.assign(form, { durationMs: Math.round(seconds * 1000) });
}
