import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { ensureExecutable } from './export/ensureExecutable';
import { resolveFfmpegPath } from './export/ffmpegPath';
import { wrapWav } from './elevenMusicOutput';

// Neither probing nor decoding a reference should follow a playlist to another file.
export const referenceAudioFormats = 'wav,mp3,mov,flac,ogg,matroska,aiff,aac,asf,ac3,ape,wv,caf,au,mpc,mpc8,amr';

// Only render the validated reference interval. Never fall back to the complete original.
export async function renderMusicReference(file: string, startMs: number, endMs: number) {
  const durationMs = endMs - startMs;
  if (!Number.isSafeInteger(startMs) || !Number.isSafeInteger(endMs) || startMs < 0 || durationMs < 50 || durationMs > 30000)
    throw new Error('请选择 0.05–30 秒的有效参考片段。');
  const ffmpeg = resolveFfmpegPath();
  if (!ffmpeg) throw new Error('找不到内置音频处理工具，未上传原曲。请修复安装后重试。');
  ensureExecutable(ffmpeg);
  const expected = durationMs * 48 * 2 * 2;
  const { stdout } = await promisify(execFile)(ffmpeg, [
    '-nostdin', '-v', 'error', '-xerror', '-protocol_whitelist', 'file',
    '-format_whitelist', referenceAudioFormats,
    '-i', file, '-map', '0:a:0', '-vn', '-sn', '-dn',
    '-af', 'aresample=48000,atrim=start_sample=' + (startMs * 48) + ':end_sample=' + (endMs * 48) + ',asetpts=PTS-STARTPTS',
    '-ar', '48000', '-ac', '2', '-c:a', 'pcm_s16le', '-f', 's16le', 'pipe:1',
  ], { windowsHide: true, timeout: 60000, maxBuffer: 6 * 1024 * 1024, encoding: 'buffer' })
    .catch(() => { throw new Error('无法在本地裁出参考片段，未上传原曲。请检查音频或转为 WAV 后再选择。'); });
  // Compressed sources can report a duration including encoder padding. Never request a range
  // beyond the samples actually decoded, or silently substitute a substantially shorter clip.
  const actualMs = Math.floor(stdout.length / (48 * 2 * 2));
  if (actualMs < 50 || stdout.length > expected || durationMs - actualMs > 100)
    throw new Error('音频实际长度与选区不符，未上传原曲。请缩短选区终点后再试。');
  const pcm = stdout.subarray(0, actualMs * 48 * 2 * 2);
  return {
    bytes: wrapWav(pcm, 'audio/pcm; channels=2', 'pcm_48000'),
    contentType: 'audio/wav', fileName: 'reference.wav', durationMs: actualMs,
  };
}
