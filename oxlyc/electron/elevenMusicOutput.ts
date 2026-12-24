import path from 'node:path';
import { unzipSync } from 'fflate';

const MAX_FILE = 100 * 1024 * 1024;
const MAX_RESPONSE = 300 * 1024 * 1024;
const MAX_METADATA = 4 * 1024 * 1024;
const MAX_EVENT = 16 * 1024 * 1024;

type Details = Record<string, unknown>;
type MusicOutput = { bytes: Buffer; contentType: string; extension: string; details?: Details };
type Mode = 'audio' | 'detailed' | 'stream' | 'detailed_stream';
type Track = { name: string; bytes: Uint8Array; contentType: string };

function invalid(): never {
  throw new Error('ElevenLabs 音乐结果不完整或格式异常，请先核对官网任务记录，避免重复计费。');
}

const isRecord = (value: unknown): value is Details => !!value && typeof value === 'object' && !Array.isArray(value);

function readJson(value: string): Details {
  let data: unknown;
  try { data = JSON.parse(value); } catch { invalid(); }
  if (!isRecord(data)) invalid();
  return data;
}

// Keep the official response fields only. Never copy a whole event (which may
// include base64 audio, error payloads or server diagnostics) into task history.
function addDetails(output: Details, input: Details) {
  const plan = input.composition_plan ?? input.compositionPlan;
  const meta = input.song_metadata ?? input.songMetadata;
  if (isRecord(plan)) output.composition_plan = plan;
  if (isRecord(meta)) output.song_metadata = meta;
  for (const [key, slice] of [
    ['words_timestamps', input.words_timestamps ?? input.wordsTimestamps],
    ['waveform_visual', input.waveform_visual ?? input.waveformVisual],
  ] as const) {
    if (slice == null) continue;
    if (!Array.isArray(slice)) invalid();
    const values = (output[key] ??= []) as unknown[];
    if (values.length + slice.length > (key === 'words_timestamps' ? 30000 : 10000)) invalid();
    for (const item of slice) {
      if (key === 'waveform_visual') {
        if (!Number.isInteger(item) || Math.abs(item) > 1000) invalid();
      } else if (!isRecord(item) || typeof item.word !== 'string' || !Number.isInteger(item.start_ms) || !Number.isInteger(item.end_ms)) invalid();
      values.push(item);
    }
  }
}

function multipart(bytes: Buffer, contentType: string) {
  const boundary = /;\s*boundary\s*=\s*(?:"([^"\r\n]+)"|([^;\s]+))/i.exec(contentType);
  const marker = boundary?.[1] ?? boundary?.[2];
  if (!/^multipart\/mixed\s*;/i.test(contentType) || !marker || marker.length > 70) invalid();
  const line = '--' + marker;
  if (bytes.toString('latin1', 0, line.length) !== line) invalid();
  const nl = bytes[line.length] === 13 ? '\r\n' : '\n';
  const delimiter = Buffer.from(nl + line, 'latin1');
  let cursor = line.length;
  let audio: Buffer | undefined, mime = '';
  const details: Details = {};
  for (let i = 0; i < 2; i++) {
    if (bytes.toString('latin1', cursor, cursor + nl.length) !== nl) invalid();
    cursor += nl.length;
    const headerLen = bytes.subarray(cursor, cursor + 16384).indexOf(nl + nl);
    if (headerLen < 0) invalid();
    const headers = bytes.toString('latin1', cursor, cursor + headerLen);
    const type = /^content-type:[ \t]*([^\r\n]+)/im.exec(headers)?.[1].trim() ?? '';
    cursor += headerLen + nl.length * 2;
    let end = bytes.indexOf(delimiter, cursor);
    // Boundary-like bytes embedded in an audio frame are not delimiter lines.
    while (end >= 0) {
      const tail = end + delimiter.length;
      if (bytes.toString('latin1', tail, tail + nl.length) === nl || bytes.toString('latin1', tail, tail + 2) === '--') break;
      end = bytes.indexOf(delimiter, tail);
    }
    if (end <= cursor) invalid();
    const part = bytes.subarray(cursor, end);
    if (/^application\/json(?:;|$)/i.test(type)) {
      if (part.length > MAX_METADATA) invalid();
      addDetails(details, readJson(part.toString('utf8')));
    } else {
      if (audio || !type) invalid();
      audio = part;
      mime = type;
    }
    cursor = end + delimiter.length;
  }
  if (!audio || !Object.keys(details).length || bytes.toString('latin1', cursor, cursor + 2) !== '--') invalid();
  return { audio, mime, details };
}

// Parse one SSE event at a time. Avoid converting an entire long song into a
// second UTF-16 string and retaining all of its base64 payloads.
function detailedStream(bytes: Buffer, contentType: string) {
  if (!/^text\/event-stream(?:;|$)/i.test(contentType)) invalid();
  const parts: Buffer[] = [], details: Details = {};
  let done = false, cursor = 0, metadataSize = 0;
  while (cursor < bytes.length) {
    let name = '', data = '';
    const start = cursor;
    while (cursor < bytes.length) {
      const lf = bytes.indexOf(10, cursor);
      const end = lf < 0 ? bytes.length : lf;
      if (end - start > MAX_EVENT) invalid();
      const line = bytes.toString('utf8', cursor, end).replace(/\r$/, '');
      cursor = end + 1;
      if (!line) break;
      if (line.startsWith('event:')) name = line.slice(6).trim();
      if (line.startsWith('data:')) data += (data ? '\n' : '') + line.slice(5).trimStart();
    }
    if (/^(?:error|failed|failure)$/.test(name)) invalid();
    if (data === '[DONE]') { done = true; continue; }
    if (!name && !data) continue;
    // The public contract names audio_chunk, but does not specify the name
    // or payload of the completion event. A clean HTTP EOF also finishes the
    // stream. Do not discard paid audio for an unfamiliar terminal marker.
    const rawChunk = name === 'audio_chunk' && !data.startsWith('{');
    if (data && !data.startsWith('{') && name && !rawChunk) continue;
    const payload: Details = rawChunk ? { audio: data.replace(/^"([^"]+)"$/, '$1') } : data ? readJson(data) : {};
    const event = name || payload.type || payload.event;
    const body = isRecord(payload.data) ? payload.data : payload;
    if (event === 'error' || event === 'failure' || event === 'failed' || payload.error || body.error) invalid();
    if (event === 'composition_plan') addDetails(details, { composition_plan: body.composition_plan ?? body });
    if (event === 'song_metadata') addDetails(details, { song_metadata: body.song_metadata ?? body });
    const audio = body.audio_base64 ?? body.audio_chunk_base64 ?? body.audio_chunk ?? body.audio ?? (event === 'audio_chunk' ? body.data : undefined);
    const annotationOnly = (audio == null || audio === '') &&
      (Array.isArray(body.words_timestamps) || Array.isArray(body.waveform_visual));
    if (!annotationOnly && (event === 'audio_chunk' || audio != null)) {
      if (done || parts.length >= 100000 || typeof audio !== 'string' || audio.length % 4 === 1 || !/^[A-Za-z0-9+/]+={0,2}$/.test(audio)) invalid();
      parts.push(Buffer.from(audio, 'base64'));
    }
    metadataSize += Math.max(0, data.length - (typeof audio === 'string' ? audio.length : 0));
    if (metadataSize > MAX_METADATA) invalid();
    addDetails(details, body);
    if (typeof event === 'string' && /^(?:done|complete|completed|completion|end|finished|stream_complete)$/.test(event)) done = true;
  }
  if (!parts.length) invalid();
  return { audio: Buffer.concat(parts), mime: '', details };
}

// ITU-T G.711. Expand companded samples into signed 16-bit PCM so the same
// WAV works in the canvas, waveform editor and exports on every platform.
function expandLaw(sample: number, mu: boolean) {
  const code = sample ^ (mu ? 0xff : 0x55);
  const exponent = (code >> 4) & 7, mantissa = code & 15;
  if (mu) {
    const value = (((mantissa << 3) + 132) << exponent) - 132;
    return code & 128 ? -value : value;
  }
  const value = ((mantissa << 4) + (exponent ? 264 : 8)) << Math.max(0, exponent - 1);
  return code & 128 ? value : -value;
}

export function wrapWav(audio: Buffer, mime: string, format: string, expectedMs?: number) {
  const [codec, rate] = format.split('_'), sampleRate = Number(rate);
  const pcm = codec === 'pcm', samples = audio.length / (pcm ? 2 : 1);
  // Prefer the server's channel count. For headerless PCM compare the actual
  // sample count against the duration of the source, plan or requested song.
  const declared = /;\s*channels\s*=\s*"?(\d+)/i.exec(mime)?.[1];
  const channels = declared ? Number(declared) : expectedMs && samples > sampleRate * expectedMs * 1.5 / 1000 ? 2 : 1;
  if (![1, 2].includes(channels) || samples % channels || samples * 2 > MAX_RESPONSE) invalid();
  const wav = Buffer.allocUnsafe(44 + samples * 2);
  wav.write('RIFF'); wav.writeUInt32LE(wav.length - 8, 4); wav.write('WAVEfmt ', 8); wav.writeUInt32LE(16, 16);
  wav.writeUInt16LE(1, 20); wav.writeUInt16LE(channels, 22); wav.writeUInt32LE(sampleRate, 24);
  wav.writeUInt32LE(sampleRate * channels * 2, 28); wav.writeUInt16LE(channels * 2, 32); wav.writeUInt16LE(16, 34);
  wav.write('data', 36); wav.writeUInt32LE(wav.length - 44, 40);
  if (pcm) {
    audio.copy(wav, 44);
    if (/^audio\/L16(?:;|$)/i.test(mime)) wav.subarray(44).swap16();
  } else {
    const lookup = Int16Array.from({ length: 256 }, (_, i) => expandLaw(i, codec === 'ulaw'));
    for (let i = 0; i < audio.length; i++) wav.writeInt16LE(lookup[audio[i]], 44 + i * 2);
  }
  return wav;
}

function audioFile(bytes: Buffer, mime: string, format: string, expectedMs?: number): MusicOutput {
  if (!bytes.length || bytes.length > MAX_RESPONSE || (mime && !/^(?:audio\/|application\/(?:octet-stream|ogg)(?:;|$))/i.test(mime))) invalid();
  const signature = bytes.toString('latin1', 0, 4);
  if (signature === 'RIFF' && bytes.toString('latin1', 8, 12) === 'WAVE') return { bytes, contentType: 'audio/wav', extension: 'wav' };
  if (signature === 'OggS') return { bytes, contentType: 'audio/ogg', extension: 'ogg' };
  if (signature === 'fLaC') return { bytes, contentType: 'audio/flac', extension: 'flac' };
  if (/^(?:pcm_(?:8000|16000|22050|24000|32000|44100|48000)|[ua]law_8000)$/.test(format)) {
    return { bytes: wrapWav(bytes, mime, format, expectedMs), contentType: 'audio/wav', extension: 'wav' };
  }
  if (signature.startsWith('ID3') || (bytes[0] === 0xff && (bytes[1] & 0xe0) === 0xe0)) return { bytes, contentType: 'audio/mpeg', extension: 'mp3' };
  invalid();
}

function planDuration(plan: unknown): number | undefined {
  if (!isRecord(plan)) return;
  const sections = plan.chunks ?? plan.sections;
  if (!Array.isArray(sections) || !sections.length || sections.length > 30) return;
  let total = 0;
  for (const section of sections) {
    if (!isRecord(section)) return;
    const duration = isRecord(section.range)
      ? Number(section.range.end_ms) - Number(section.range.start_ms)
      : Number(section.duration_ms);
    if (!Number.isInteger(duration) || duration <= 0) return;
    total += duration;
  }
  return total;
}

export function parseElevenMusicOutput(bytes: Buffer, contentType: string, format: string, mode: Mode, expectedMs?: number): MusicOutput {
  if (!bytes.length || bytes.length > MAX_RESPONSE) invalid();
  if (mode === 'audio' || mode === 'stream') return audioFile(bytes, contentType, format, expectedMs);
  const { audio, mime, details } = mode === 'detailed' ? multipart(bytes, contentType) : detailedStream(bytes, contentType);
  const visual = details.waveform_visual;
  const duration = Array.isArray(visual) && visual.length ? visual.length * 250 : expectedMs ?? planDuration(details.composition_plan);
  return { ...audioFile(audio, mime, format, duration), details };
}

export function decodeElevenTracks(bytes: Uint8Array, format: string, expectedMs?: number): Track[] {
  if (!bytes.length || bytes.length > MAX_RESPONSE) invalid();
  let total = 0, count = 0;
  const files = unzipSync(bytes, { filter: file => {
    if (!/\.(?:mp3|wav|ogg|opus|flac|pcm|raw|ulaw|alaw|mulaw|s16le)$/i.test(file.name)) return false;
    count++; total += file.originalSize;
    if (count > 6 || file.originalSize > MAX_FILE || total > MAX_RESPONSE) throw new Error('分轨文件超过本地处理上限。');
    return true;
  } });
  const entries = Object.entries(files);
  if (entries.length !== count || ![2, 6].includes(count)) invalid();
  const names = new Set<string>();
  let outputSize = 0;
  return entries.map(([key, data]) => {
    const basename = path.posix.parse(key.replace(/\\/g, '/')).name;
    const output = audioFile(Buffer.from(data.buffer, data.byteOffset, data.byteLength), '', format, expectedMs);
    outputSize += output.bytes.length;
    if (outputSize > MAX_RESPONSE || output.bytes.length > MAX_FILE) throw new Error('分轨文件超过本地处理上限。');
    const name = basename + '.' + output.extension;
    if (!basename || basename.length > 200 || /[<>:"|?*\p{Cc}]/u.test(basename) || names.has(name.toLowerCase())) invalid();
    names.add(name.toLowerCase());
    return { name, bytes: output.bytes, contentType: output.contentType };
  });
}
