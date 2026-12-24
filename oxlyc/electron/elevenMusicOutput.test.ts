import { zipSync } from 'fflate';
import { describe, expect, it } from 'vitest';
import { decodeElevenTracks, parseElevenMusicOutput } from './elevenMusicOutput';

const mp3 = Buffer.from('ID3\0\0\0\r\n--music-not-a-boundary\n\xff\r', 'latin1');
const plan = { chunks: [{ duration_ms: 3000, text: '[Intro]', positive_styles: ['piano'] }] };
const song = { title: '原野', description: '晨雾', genres: ['ambient'], languages: [], is_explicit: false };
const word = { word: '雨', start_ms: 1500, end_ms: 1800 };
const metadata = { composition_plan: plan, song_metadata: song, words_timestamps: [word], waveform_visual: [-12, 0, 180] };
const mixed = 'multipart/mixed; boundary="music"';
function multipart(nl: string) {
  return Buffer.concat([
    Buffer.from(['--music', 'Content-Type: application/json; charset=utf-8', '', JSON.stringify({ ...metadata, debug: 'omit' }),
      '--music', 'Content-Type: audio/mpeg', 'Content-Disposition: attachment; filename="../../song.mp3"', '', ''].join(nl)),
    mp3, Buffer.from(nl + '--music--' + nl),
  ]);
}

describe('Eleven Music detailed outputs', () => {
  it.each(['\r\n', '\n'])('extracts metadata and preserves binary data including line breaks in %j multipart', nl => {
    expect(parseElevenMusicOutput(multipart(nl), mixed, 'auto', 'detailed')).toEqual({
      bytes: mp3, contentType: 'audio/mpeg', extension: 'mp3', details: metadata,
    });
  });

  it('requires complete multipart boundaries and never passes server diagnostics through to users', () => {
    const parse = (bytes: Buffer, type = mixed) => parseElevenMusicOutput(bytes, type, 'auto', 'detailed');
    expect(() => parse(multipart('\n').subarray(0, -3))).toThrow('不完整');
    expect(() => parse(multipart('\n'), 'multipart/mixed; boundary=wrong')).toThrow('不完整');
    expect(() => parse(Buffer.from('--music\nContent-Type: application/json\n\nsecret\n--music--'))).toThrow('不完整');
  });

  it('collects metadata, audio chunks, timestamps and visual slices from SSE in delivery order', () => {
    const stream = [
      ': keep-alive',
      'event: composition_plan\ndata: ' + JSON.stringify(plan),
      'event: song_metadata\ndata: ' + JSON.stringify({ song_metadata: song }),
      'event: audio_chunk\ndata: ' + JSON.stringify({ audio_base64: mp3.subarray(0, 2).toString('base64'), words_timestamps: [], waveform_visual: [-12] }),
      'data: ' + JSON.stringify({ type: 'audio_chunk', data: { audio: mp3.subarray(2).toString('base64'), words_timestamps: [word], waveform_visual: [0, 180] } }),
      'event: complete\ndata: {}',
    ].join('\n\n').replace(/\n/g, '\r\n');
    expect(parseElevenMusicOutput(Buffer.from(stream), 'text/event-stream; charset=utf-8', 'auto', 'detailed_stream')).toEqual({
      bytes: mp3, details: metadata, extension: 'mp3', contentType: 'audio/mpeg',
    });
  });

  it('keeps complete SSE audio on clean HTTP EOF regardless of the terminal event name', () => {
    const chunk = 'event: audio_chunk\ndata: {"audio_base64":"SUQz"}\n\n';
    for (const end of ['', 'event: music_finished\ndata: null\n\n', 'event: end_of_generation\ndata: {}\n\n', 'data: [DONE]']) {
      const parsed = parseElevenMusicOutput(Buffer.from(chunk + end), 'text/event-stream', 'auto', 'detailed_stream');
      expect(parsed.bytes.toString()).toBe('ID3');
    }
  });

  it('uses the response plan to preserve stereo when auto duration is enabled and waveform data is disabled', () => {
    const raw = Buffer.alloc(8000 * 3 * 2 * 2);
    const stream = [
      'event: composition_plan\ndata: ' + JSON.stringify(plan),
      'event: audio_chunk\ndata: ' + raw.toString('base64'),
      'event: audio_chunk\ndata: ' + JSON.stringify({ audio_base64: '', words_timestamps: [word] }),
    ].join('\n\n');
    const parsed = parseElevenMusicOutput(Buffer.from(stream), 'text/event-stream', 'pcm_8000', 'detailed_stream');
    expect(parsed.bytes.readUInt16LE(22)).toBe(2);
    expect(parsed.details).toEqual({ composition_plan: plan, words_timestamps: [word] });
  });

  it('rejects partial or failed SSE, bad base64, malformed metadata and a non-audio response', () => {
    const chunk = 'event: audio_chunk\ndata: {"audio_base64":"SUQz"}\n\n';
    const parse = (s: string) => parseElevenMusicOutput(Buffer.from(s), 'text/event-stream', 'auto', 'detailed_stream');
    expect(() => parse(chunk + 'event: audio_chunk\ndata: {"audio":')).toThrow('不完整');
    expect(() => parse(chunk + 'event: error\ndata: {"message":"secret"}\n\ndata: [DONE]')).toThrow('不完整');
    expect(() => parse(chunk.replace('SUQz', 'SUQz@') + 'data: [DONE]')).toThrow('不完整');
    expect(() => parse(chunk + 'data: {"waveform_visual":[1001]}\n\ndata: [DONE]')).toThrow('不完整');
    expect(() => parseElevenMusicOutput(mp3, 'application/json', 'auto', 'audio')).toThrow('不完整');
    expect(() => parseElevenMusicOutput(Buffer.from('<html>'), 'audio/mpeg', 'auto', 'stream')).toThrow('不完整');
  });
});

describe('Eleven Music audio formats', () => {
  it('keeps encoded MP3 and Ogg Opus data without re-encoding', () => {
    expect(parseElevenMusicOutput(mp3, 'audio/mpeg', 'mp3_48000_320', 'audio').bytes).toBe(mp3);
    const ogg = Buffer.from('OggS\0OpusHead');
    expect(parseElevenMusicOutput(ogg, 'application/octet-stream', 'opus_48000_96', 'stream')).toEqual({
      bytes: ogg, contentType: 'audio/ogg', extension: 'ogg',
    });
  });

  it.each([8000, 16000, 22050, 24000, 32000, 44100, 48000])('wraps mono and stereo PCM at %i Hz in playable WAV files', rate => {
    for (const channels of [1, 2]) {
      const pcm = Buffer.alloc(rate * channels * 2, 12);
      const output = parseElevenMusicOutput(pcm, 'audio/pcm', 'pcm_' + rate, 'audio', 1000);
      expect(output.extension).toBe('wav');
      expect(output.contentType).toBe('audio/wav');
      expect(output.bytes.toString('ascii', 0, 4)).toBe('RIFF');
      expect(output.bytes.readUInt32LE(4)).toBe(output.bytes.length - 8);
      expect(output.bytes.readUInt16LE(22)).toBe(channels);
      expect(output.bytes.readUInt32LE(24)).toBe(rate);
      expect(output.bytes.readUInt32LE(28)).toBe(rate * channels * 2);
      expect(output.bytes.readUInt32LE(40)).toBe(pcm.length);
      expect(output.bytes.subarray(44).equals(pcm)).toBe(true);
      expect(parseElevenMusicOutput(output.bytes, 'audio/wav', 'pcm_' + rate, 'audio').bytes).toBe(output.bytes);
    }
  });

  it('honors explicit channel and byte order information and rejects partial samples', () => {
    const pcm = Buffer.from([1, 2, 3, 4]);
    const out = parseElevenMusicOutput(pcm, 'audio/L16; channels=2', 'pcm_48000', 'stream');
    expect(out.bytes.readUInt16LE(22)).toBe(2);
    expect(out.bytes.subarray(44)).toEqual(Buffer.from([2, 1, 4, 3]));
    expect(() => parseElevenMusicOutput(pcm.subarray(1), 'audio/pcm', 'pcm_48000', 'stream')).toThrow('不完整');
  });

  it('expands both G.711 encodings with the correct signed amplitudes', () => {
    const decode = (format: string, codes: number[]) => {
      const { bytes } = parseElevenMusicOutput(Buffer.from(codes), '', format, 'audio');
      expect(bytes.readUInt32LE(24)).toBe(8000);
      return codes.map((_, i) => bytes.readInt16LE(44 + 2 * i));
    };
    expect(decode('ulaw_8000', [0, 128, 127, 255])).toEqual([-32124, 32124, 0, 0]);
    expect(decode('alaw_8000', [42, 170, 85, 213])).toEqual([-32256, 32256, -8, 8]);
  });
});

describe('video music/SFX and stem ZIP files', () => {
  it('imports two video tracks, stripping paths and converting raw audio to WAV', () => {
    const pcm = Buffer.alloc(4);
    const zip = zipSync({ '..\\music.pcm': pcm, 'sub/sfx.pcm': pcm, 'readme.txt': mp3 });
    const tracks = decodeElevenTracks(zip, 'pcm_44100');
    expect(tracks.map(track => track.name)).toEqual(['music.wav', 'sfx.wav']);
    expect(tracks.every(t => t.contentType === 'audio/wav' && t.bytes.length === 48)).toBe(true);
  });
  it('supports six named stems and refuses missing, excessive, empty or colliding tracks', () => {
    const files = Object.fromEntries(['vocals', 'drums', 'bass', 'guitar', 'piano', 'other'].map(n => [n + '.mp3', mp3]));
    const decode = (items: Record<string, Uint8Array>) => decodeElevenTracks(zipSync(items), 'mp3_44100_128');
    expect(decode(files).map(t => t.name)).toEqual(Object.keys(files));
    expect(() => decode({ 'only.mp3': mp3 })).toThrow('不完整');
    expect(() => decode({ ...files, 'extra.mp3': mp3 })).toThrow('上限');
    expect(() => decode({ 'one.mp3': mp3, 'two.mp3': Buffer.alloc(0) })).toThrow('不完整');
    expect(() => decode({ 'dir/ONE.mp3': mp3, 'one.mp3': mp3 })).toThrow('不完整');
  });
});
