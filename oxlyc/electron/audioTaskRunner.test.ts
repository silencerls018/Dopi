import { describe, it, expect, vi, afterEach } from "vitest";

// 隔离 runtime（重 electron 依赖）：只桩 audioTaskRunner 用到的出口。
vi.mock("./runtime", () => ({
  buildProfileHttpRequest: vi.fn(() => ({
    method: "POST",
    url: "https://api.apimart.ai/v1/audio/speech",
    headers: { Authorization: "Bearer k", "Content-Type": "application/json" },
    query: {},
    body: { model: "gpt-4o-mini-tts", input: "hi", voice: "alloy", response_format: "wav", speed: 1 },
    preview: {},
  })),
}));
// importLocalFile 已抽到独立资产模块（runtime 巨壳减负）——在这桩，避免触真 writeAsset 落盘。
vi.mock("./assets/localFileImport", () => ({
  importLocalFile: vi.fn(async () => ({ id: "asset-1", name: "tts.wav", data: { url: "oxlyc-local://asset/p/tts.wav" } })),
}));

import { runAudioTask } from "./audioTaskRunner";
import type { Model, Vendor } from "./catalog/types";

const vendor = { key: "apimart", name: "APIMart", enabled: true, baseUrlHint: "https://api.apimart.ai", authType: "bearer", authHeader: "Authorization", createdAt: "", updatedAt: "" } as Vendor;
const ttsModel = { modelKey: "gpt-4o-mini-tts", vendorKey: "apimart", labelZh: "TTS", kind: "audio", enabled: true, createdAt: "", updatedAt: "" } as Model;
const whisperModel = { modelKey: "whisper-1", vendorKey: "apimart", labelZh: "Whisper", kind: "audio", enabled: true, createdAt: "", updatedAt: "" } as Model;

describe("runAudioTask（音频同步执行路径）", () => {
  afterEach(() => vi.unstubAllGlobals());

  it('sends native output_format query parameters and keeps WAV bytes labelled correctly', async () => {
    const { buildProfileHttpRequest } = await import('./runtime');
    vi.mocked(buildProfileHttpRequest).mockReturnValueOnce({ method: 'POST', url: 'https://api.elevenlabs.io/v1/text-to-speech/voice', headers: {}, query: { output_format: 'wav_44100' }, body: { text: 'Hello' }, preview: {} });
    const fetch = vi.fn(async () => new Response(new Uint8Array([1, 2, 3]), { headers: { 'content-type': 'application/octet-stream' } }));
    vi.stubGlobal('fetch', fetch);
    const result = await runAudioTask({ vendor, model: ttsModel, apiKey: 'k', request: { kind: 'text_to_audio', prompt: 'Hello' } as never,
      kind: 'text_to_audio', taskId: 'wav', projectId: 'p', nodeId: 'n', mapping: null });
    expect(fetch.mock.calls[0][0]).toBe('https://api.elevenlabs.io/v1/text-to-speech/voice?output_format=wav_44100');
    expect(result.raw).toMatchObject({ response_format: 'wav' });
    const { importLocalFile } = await import('./assets/localFileImport');
    expect(importLocalFile).toHaveBeenLastCalledWith(expect.objectContaining({ contentType: 'audio/wav', fileName: 'tts-wav.wav' }));
  });

  it('preserves MP3 responses from native music endpoints instead of labelling them WAV', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => new Response(new Uint8Array([1, 2, 3]), { headers: { 'content-type': 'audio/mpeg' } })));
    const result = await runAudioTask({ vendor, model: ttsModel, apiKey: 'k', request: { kind: 'text_to_audio', prompt: 'music' } as never,
      kind: 'text_to_audio', taskId: 'mp3', projectId: 'p', nodeId: 'n', mapping: null });
    expect(result.raw).toMatchObject({ response_format: 'mp3' });
    const { importLocalFile } = await import('./assets/localFileImport');
    expect(importLocalFile).toHaveBeenLastCalledWith(expect.objectContaining({ contentType: 'audio/mpeg', fileName: 'tts-mp3.mp3' }));
  });

  it("TTS：二进制响应 → 落成 audio 资产（type=audio + oxlyc-local url）", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => new Response(new Uint8Array([1, 2, 3, 4]).buffer, { status: 200 })));
    const result = await runAudioTask({
      vendor, model: ttsModel, apiKey: "k",
      request: { kind: "text_to_audio", prompt: "海风轻拂", extras: { voice: "alloy", speed: 1 } } as never,
      kind: "text_to_audio", taskId: "t1", projectId: "p", nodeId: "n", mapping: null,
    });
    expect(result.status).toBe("succeeded");
    expect(result.assets).toHaveLength(1);
    expect(result.assets[0].type).toBe("audio");
    expect(result.assets[0].url).toContain("oxlyc-local://");
  });

  it("Whisper：multipart → 同步 JSON 文本（无资产，raw.text 落文本）", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => new Response(JSON.stringify({ text: "你好世界", segments: [] }), { status: 200, headers: { "Content-Type": "application/json" } })));
    const result = await runAudioTask({
      vendor, model: whisperModel, apiKey: "k",
      request: { kind: "transcribe", prompt: "", extras: { archetypeInput: { file: "data:audio/wav;base64,AAAA" }, language: "zh" } } as never,
      kind: "transcribe", taskId: "t2", projectId: "p", nodeId: "n", mapping: null,
    });
    expect(result.status).toBe("succeeded");
    expect(result.assets).toHaveLength(0);
    expect((result.raw as { text?: string }).text).toBe("你好世界");
  });

  it("TTS 空音频 → 明确报错（不静默落空资产）", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => new Response(new ArrayBuffer(0), { status: 200 })));
    await expect(runAudioTask({
      vendor, model: ttsModel, apiKey: "k",
      request: { kind: "text_to_audio", prompt: "hi", extras: {} } as never,
      kind: "text_to_audio", taskId: "t3", projectId: "p", nodeId: "n", mapping: null,
    })).rejects.toThrow(/空音频/);
  });

  it("Whisper 无音频来源 → 明确提示需先连音频", async () => {
    await expect(runAudioTask({
      vendor, model: whisperModel, apiKey: "k",
      request: { kind: "transcribe", prompt: "", extras: {} } as never,
      kind: "transcribe", taskId: "t4", projectId: "p", nodeId: "n", mapping: null,
    })).rejects.toThrow(/未提供音频/);
  });
});
