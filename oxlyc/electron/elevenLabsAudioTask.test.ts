import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { beforeEach, afterEach, describe, it, expect, vi } from "vitest";
import { zipSync } from "fflate";
vi.mock("./assets/localAssetFile", () => ({ readOxlycLocalAsset: () => null }));
vi.mock("./projects/repository", () => ({
  resolveProjectRelativePath: (project: string, file: string) =>
    path.join(process.env.ELEVEN_TEST_ROOT!, project, file),
}));
vi.mock("./assets/localFileImport", () => ({
  importLocalFile: vi.fn(async (input) => ({
    id: input.fileName,
    name: input.fileName,
    data: { url: `oxlyc-local://asset/p/${input.fileName}` },
  })),
}));
vi.mock("./export/mediaProbe", () => ({
  probeMediaMetadata: vi.fn(async () => ({ hasAudio: true, durationSeconds: 60 })),
}));
import { runElevenLabsAudioTask, decodeElevenStems } from "./elevenLabsAudioTask";
import { wrapWav } from "./elevenMusicOutput";
import { buildElevenMusicPlan } from "./catalog/elevenLabsMusicPlan";
import { blankArrangement } from "./catalog/elevenMusicArrangement";
import { elevenLabsOperation, type ElevenModel } from "./catalog/elevenLabsSchema";
import { probeMediaMetadata } from "./export/mediaProbe";
import type { AudioTaskInput } from "./audioTaskRunner";

let root: string;
const bytes = new Uint8Array([73, 68, 51, 4, 0]);
const music: ElevenModel = { id: "music_v2_5", name: "Music", capability: "music" };
// Give the reference path real, non-uniform audio so an incorrect selection is detectable.
const samples = Buffer.alloc(8000 * 60 * 2);
for (let i = 0; i < 8000 * 60; i++) samples.writeInt16LE((Math.floor(i / 8000) + 1) * 100, i * 2);
const testWav = wrapWav(samples, "audio/pcm; channels=1", "pcm_8000");
const testAudio = "data:audio/wav;base64," + testWav.toString("base64");
const input = (spec = music, mode = "reference_music", extras: Record<string, unknown> = {}): AudioTaskInput =>
  ({
    vendor: { key: "elevenlabs", baseUrlHint: "https://api.elevenlabs.io" },
    model: { modelKey: spec.id, meta: { elevenLabs: spec } },
    apiKey: "configured-key",
    projectId: "p",
    taskId: "t",
    nodeId: "n",
    kind: "text_to_audio",
    mapping: { create: elevenLabsOperation(spec) },
    request: {
      kind: "text_to_audio",
      prompt: "cinematic, piano, no vocals",
      extras: {
        archetype: { id: `elevenlabs-${spec.id}`, modeId: mode },
        archetypeInput: { reference_audio_urls: [testAudio] },
        audio_start_seconds: 10,
        audio_end_seconds: 20,
        music_length_ms: 30000,
        ...extras,
      },
    },
  }) as AudioTaskInput;
beforeEach(() => {
  root = fs.mkdtempSync(path.join(os.tmpdir(), "eleven-audio-test-"));
  vi.stubEnv("ELEVEN_TEST_ROOT", root);
  vi.mocked(probeMediaMetadata).mockResolvedValue({ kind: "audio", hasAudio: true, durationSeconds: 60 });
});
afterEach(() => {
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
  fs.rmSync(root, { recursive: true, force: true });
});
const successfulFetch = () =>
  vi.fn(async (url: string, init: RequestInit) => {
    expect(init.headers).toMatchObject({ "xi-api-key": "configured-key" });
    return url.includes("/upload")
      ? Response.json({ song_id: "stored-song" })
      : new Response(bytes, { headers: { "content-type": "audio/mpeg" } });
  });

describe("ElevenLabs native audio operations", () => {
  const speech: ElevenModel = { id: "eleven_v4_turbo", name: "Turbo", capability: "speech" };
  it("preserves the rejection and request ID without echoing credentials, voice ID or dialogue", async () => {
    const requestId = "a4444444-bbbb-cccc-dddd-eeeeeeeeeeee";
    const task = input(speech, "speech", { voice_id: "voice123" });
    const fetch = vi.fn(async () => Response.json({ detail: { code: "unauthorized",
      message: "Account limited: " + task.request.prompt + " configured-key voice123 user@example.org https://example.com/private" } },
      { status: 401, headers: { "request-id": requestId } }));
    vi.stubGlobal("fetch", fetch);
    const result = runElevenLabsAudioTask(task);
    await expect(result).rejects.toThrow("HTTP 401（unauthorized）");
    await expect(result).rejects.toThrow("Account limited");
    await expect(result).rejects.toThrow(requestId);
    await expect(result).rejects.not.toThrow(/configured-key|cinematic|voice123|example/);
    expect(fetch).toHaveBeenCalledTimes(1);
  });
  it("keeps a speech-specific missing permission separate from clone permissions", async () => {
    const fetch = vi.fn(async () => Response.json({ detail: { status: "unauthorized",
      message: "The API key you used is missing the permission text_to_speech to execute this operation." } }, { status: 401 }));
    vi.stubGlobal("fetch", fetch);
    const result = runElevenLabsAudioTask(input(speech, "speech", { voice_id: "voice123" }));
    await expect(result).rejects.toThrow("Text to Speech");
    await expect(result).rejects.not.toThrow(/voices_write|密钥无效/);
    expect(fetch).toHaveBeenCalledTimes(1);
  });
  it("refuses an unrelated vendor or missing credential before submitting", async () => {
    const fetch = successfulFetch();
    vi.stubGlobal("fetch", fetch);
    await expect(runElevenLabsAudioTask({ ...input(), apiKey: "" })).rejects.toThrow("API key missing");
    await expect(runElevenLabsAudioTask({ ...input(), vendor: { ...input().vendor, key: "foreign" } })).rejects.toThrow("官方接入地址");
    expect(fetch).not.toHaveBeenCalled();
  });
  it("identifies a music-only permission failure without attempting voice creation", async () => {
    const fetch = vi.fn(async (_url:string) => Response.json({detail:{code:"unauthorized",
      message:"The API key you used is missing the permission music_generation to execute this operation."}}, {status:401}));
    vi.stubGlobal("fetch",fetch);
    const result=runElevenLabsAudioTask(input(music,"music"));
    await expect(result).rejects.toThrow("music_generation");
    await expect(result).rejects.not.toThrow(/voices_write|密钥无效/);
    expect(fetch.mock.calls.map(([url])=>new URL(url).pathname)).toEqual(["/v1/music"]);
  });
  it("sends a plan without prompt-only fields, preserving seed zero, model and response metadata", async () => {
    const metadata = {
      composition_plan: { chunks: [{ text: "[Verse]", duration_ms: 30000, positive_styles: ["pop"] }] },
      song_metadata: { title: "Sea" },
      words_timestamps: [{ word: "sea", start_ms: 0, end_ms: 200 }],
      waveform_visual: [-250, 0, 250],
    };
    const fetch = successfulFetch();
    fetch.mockImplementationOnce(
      async () =>
        new Response(
          Buffer.concat([
            Buffer.from(
              "--music\r\nContent-Type: application/json\r\n\r\n" +
                JSON.stringify(metadata) +
                "\r\n--music\r\nContent-Type: audio/mpeg\r\n\r\n",
            ),
            Buffer.from(bytes),
            Buffer.from("\r\n--music--\r\n"),
          ]),
          { headers: { "content-type": "multipart/mixed; boundary=music", "song-id": "saved" } },
        ),
    );
    vi.stubGlobal("fetch", fetch);
    const result = await runElevenLabsAudioTask(
      input(music, "arrange_music", {
        music_arrangement: blankArrangement(),
        music_seed: "0",
        music_response: "detailed",
        finetune_id: "tune",
        finetune_strength: 0.45,
        sign_with_c2pa: true,
      }),
    );
    expect(fetch.mock.calls[0][0]).toBe("https://api.elevenlabs.io/v1/music/detailed?output_format=auto");
    const body = JSON.parse(String(fetch.mock.calls[0][1].body));
    expect(body).toMatchObject({
      model_id: "music_v2_5",
      seed: 0,
      finetune_id: "tune",
      finetune_strength: 0.45,
      with_timestamps: true,
      with_waveform_visual: true,
      sign_with_c2pa: true,
    });
    expect(body.composition_plan.chunks).toHaveLength(2);
    for (const key of ["prompt", "music_length_ms", "force_instrumental"]) expect(body).not.toHaveProperty(key);
    expect(result.raw).toMatchObject({ songId: "saved", musicDetails: metadata });
  });
  it("does not send a billable upload for a bad option, conflict or invalid composition", async () => {
    const fetch = successfulFetch();
    vi.stubGlobal("fetch", fetch);
    for (const extras of [
      { music_private: true },
      { music_response: "stream", sign_with_c2pa: true },
      { music_seed: -1 },
      { music_context: "bad" },
    ])
      await expect(runElevenLabsAudioTask(input(music, "reference_music", extras))).rejects.toThrow();
    await expect(
      runElevenLabsAudioTask(input(music, "arrange_music", { music_arrangement: { sections: [] } })),
    ).rejects.toThrow();
    expect(fetch).not.toHaveBeenCalled();
  });
  it("extracts a plan once and reuses the resulting song in edits", async () => {
    const fetch = successfulFetch();
    vi.stubGlobal("fetch", fetch);
    fetch.mockImplementationOnce(async () =>
      Response.json({ song_id: "extracted", composition_plan: { chunks: [] }, waveform_visual: [0] }),
    );
    const results = await Promise.all([
      runElevenLabsAudioTask(input(music, "extract_music")),
      runElevenLabsAudioTask(input(music, "extract_music")),
    ]);
    await runElevenLabsAudioTask(input(music, "extract_music"));
    expect(results[0].raw).toMatchObject({ songId: "extracted", musicDetails: { waveform_visual: [0] } });
    expect(fetch).toHaveBeenCalledTimes(1);
    const form = fetch.mock.calls[0][1].body as FormData;
    expect(form.get("extract_composition_plan")).toBe(music.id);
    expect(form.get("with_waveform_visual")).toBe("true");
    await runElevenLabsAudioTask(input(music, "inpaint", { edit_direction: "after" }));
    expect(fetch).toHaveBeenCalledTimes(2);
    expect(JSON.parse(String(fetch.mock.calls[1][1].body)).composition_plan.chunks[0].song_id).toBe("extracted");
  });
  it("keeps optional duration out of ordinary requests and stores no song in enterprise mode", async () => {
    const fetch = successfulFetch();
    vi.stubGlobal("fetch", fetch);
    await runElevenLabsAudioTask(
      input(music, "music", {
        music_auto_length: true,
        music_private: true,
        music_response: "stream",
        force_instrumental: false,
      }),
    );
    expect(fetch.mock.calls[0][0]).toContain("/v1/music/stream?output_format=auto&enable_logging=false");
    expect(JSON.parse(String(fetch.mock.calls[0][1].body))).toEqual({
      prompt: "cinematic, piano, no vocals",
      model_id: music.id,
      force_instrumental: false,
    });
  });
  it("submits video, style tags and optional SFX, then imports two separate tracks", async () => {
    vi.mocked(probeMediaMetadata).mockResolvedValueOnce({ kind: "video", hasAudio: true, durationSeconds: 5 });
    const fetch = successfulFetch();
    vi.stubGlobal("fetch", fetch);
    fetch.mockImplementationOnce(
      async () =>
        new Response(zipSync({ "music.mp3": bytes, "sfx.mp3": bytes }), {
          headers: { "content-type": "application/zip" },
        }),
    );
    const result = await runElevenLabsAudioTask(
      input(music, "video_music", {
        add_sfx: true,
        separate_tracks: true,
        video_tags: "晨光，海风",
        archetypeInput: { reference_video_urls: ["data:video/mp4;base64,AAAA"] },
        finetune_id: "tune",
        sign_with_c2pa: true,
      }),
    );
    const [url, init] = fetch.mock.calls[0],
      form = init.body as FormData;
    expect(url).toContain("/v1/music/video-to-music?output_format=mp3_44100_128");
    expect(form.getAll("videos")).toHaveLength(1);
    expect(form.getAll("tags")).toEqual(["晨光", "海风"]);
    expect(form.get("finetune_id")).toBe("tune");
    expect(form.get("sign_with_c2pa")).toBe("true");
    expect(result.raw).toMatchObject({ elevenLabsMode: "video_music", separateTracks: true });
    expect(result.assets.map((x) => x.assetName)).toEqual(["music.mp3", "sfx.mp3"]);
  });
  it("probes a real WAV with the bundled ffprobe before converting it", async () => {
    const real = await vi.importActual<typeof import("./export/mediaProbe")>("./export/mediaProbe");
    vi.mocked(probeMediaMetadata).mockImplementationOnce(real.probeMediaMetadata);
    const wav = Buffer.alloc(44 + 8000 * 5 * 2);
    wav.write("RIFF");
    wav.writeUInt32LE(wav.length - 8, 4);
    wav.write("WAVEfmt ", 8);
    wav.writeUInt32LE(16, 16);
    wav.writeUInt16LE(1, 20);
    wav.writeUInt16LE(1, 22);
    wav.writeUInt32LE(8000, 24);
    wav.writeUInt32LE(16000, 28);
    wav.writeUInt16LE(2, 32);
    wav.writeUInt16LE(16, 34);
    wav.write("data", 36);
    wav.writeUInt32LE(wav.length - 44, 40);
    vi.stubGlobal("fetch", successfulFetch());
    const result = await runElevenLabsAudioTask(
      input({ id: "sts", name: "STS", capability: "conversion" }, "conversion", {
        voice_id: "voice",
        archetypeInput: { reference_audio_urls: [`data:audio/wav;base64,${wav.toString("base64")}`] },
      }),
    );
    expect(result.assets[0].durationSeconds).toBe(5);
  });
  it("converts the connected performance with the chosen voice using multipart, not TTS", async () => {
    const fetch = successfulFetch();
    vi.stubGlobal("fetch", fetch);
    const result = await runElevenLabsAudioTask(
      input({ id: "eleven_multilingual_sts_v2", name: "STS", capability: "conversion" }, "conversion", {
        voice_id: "my-clone",
        remove_background_noise: true,
      }),
    );
    expect(fetch).toHaveBeenCalledTimes(1);
    expect(fetch.mock.calls[0][0]).toBe(
      "https://api.elevenlabs.io/v1/speech-to-speech/my-clone?output_format=mp3_44100_128",
    );
    const form = fetch.mock.calls[0][1].body as FormData;
    expect(form.get("audio")).toBeInstanceOf(Blob);
    expect(form.get("model_id")).toBe("eleven_multilingual_sts_v2");
    expect(form.get("remove_background_noise")).toBe("true");
    expect(result.assets[0]).toMatchObject({ type: "audio", durationSeconds: 60 });
  });
  it("refuses an overlong conversion or invalid reference before any paid request", async () => {
    const fetch = successfulFetch();
    vi.stubGlobal("fetch", fetch);
    vi.mocked(probeMediaMetadata).mockResolvedValueOnce({ kind: "audio", hasAudio: true, durationSeconds: 301 });
    await expect(
      runElevenLabsAudioTask(
        input({ id: "sts", name: "STS", capability: "conversion" }, "conversion", { voice_id: "v" }),
      ),
    ).rejects.toThrow("5 分钟");
    await expect(runElevenLabsAudioTask(input(music, "reference_music", { audio_end_seconds: 45 }))).rejects.toThrow(
      "30 秒",
    );
    await expect(runElevenLabsAudioTask(input(music, "inpaint", { audio_end_seconds: 11 }))).rejects.toThrow(
      "至少 3 秒",
    );
    expect(fetch).not.toHaveBeenCalled();
  });
  it("uploads once, reuses the stored song after failed generation, and builds a native conditioning plan", async () => {
    const fetch = successfulFetch();
    vi.stubGlobal("fetch", fetch);
    fetch.mockImplementationOnce(async () => Response.json({ song_id: "stored-song" }));
    fetch.mockImplementationOnce(async () => new Response("", { status: 503 }));
    await expect(runElevenLabsAudioTask(input())).rejects.toThrow("HTTP 503");
    await runElevenLabsAudioTask(input());
    expect(fetch.mock.calls.filter(([url]) => url.includes("/upload"))).toHaveLength(1);
    const body = JSON.parse(fetch.mock.calls[2][1].body as string);
    expect(body).not.toHaveProperty("prompt");
    expect(body).not.toHaveProperty("force_instrumental");
    expect(body.composition_plan.chunks[0]).toMatchObject({
      duration_ms: 30000,
      conditioning_ref: { song_id: "stored-song", range: { start_ms: 0, end_ms: 10000 } },
    });
  });
  it("uploads only the chosen 15–37 s and preserves the requested 20 s song duration", async () => {
    const real = await vi.importActual<typeof import("./export/mediaProbe")>("./export/mediaProbe");
    vi.mocked(probeMediaMetadata).mockImplementationOnce(real.probeMediaMetadata);
    const fetch = successfulFetch();
    vi.stubGlobal("fetch", fetch);
    const source = wrapWav(samples.subarray(0, 37720 * 16), "audio/pcm; channels=1", "pcm_8000");
    const archetypeInput = { reference_audio_urls: ["data:audio/wav;base64," + source.toString("base64")] };
    const task = input(music, "reference_music", {
      archetypeInput,
      audio_start_seconds: 15, audio_end_seconds: 37, music_length_ms: 20000, condition_strength: "xhigh",
    });
    await runElevenLabsAudioTask(task);
    const file = (fetch.mock.calls[0][1].body as FormData).get("file") as File;
    expect(file.name).toBe("reference.wav");
    expect(file.type).toBe("audio/wav");
    const data = Buffer.from(await file.arrayBuffer());
    expect(data.length).toBe(44 + 22000 * 48 * 4);
    expect(data.readUInt32LE(24)).toBe(48000);
    expect(data.readUInt16LE(22)).toBe(2);
    // The first and last complete seconds correspond to 1600 and 3700, converted to stereo at -3 dB.
    expect(data.readInt16LE(44 + 24000 * 4)).toBeCloseTo(1600 / Math.SQRT2, -1);
    expect(data.readInt16LE(data.length - 24000 * 4)).toBeCloseTo(3700 / Math.SQRT2, -1);
    const plan = JSON.parse(String(fetch.mock.calls[1][1].body)).composition_plan;
    expect(plan.chunks[0]).toMatchObject({ duration_ms: 20000, condition_strength: "xhigh",
      conditioning_ref: { song_id: "stored-song", range: { start_ms: 0, end_ms: 22000 } } });
    await runElevenLabsAudioTask(input(music, "reference_music", { archetypeInput, audio_start_seconds: 14, audio_end_seconds: 36 }));
    expect(fetch.mock.calls.filter(([url]) => url.includes("/upload"))).toHaveLength(2);
    expect(task.request.extras?.audio_start_seconds).toBe(15);
  });
  it("reuses a previously stored full song with its original range and never uploads it again", async () => {
    const fetch = successfulFetch();
    vi.stubGlobal("fetch", fetch);
    await runElevenLabsAudioTask(input(music, "inpaint"));
    const file = (fetch.mock.calls[0][1].body as FormData).get("file") as File;
    expect(Buffer.from(await file.arrayBuffer()).equals(testWav)).toBe(true);
    await runElevenLabsAudioTask(input());
    expect(fetch.mock.calls.filter(([url]) => url.includes("/upload"))).toHaveLength(1);
    const plan = JSON.parse(String(fetch.mock.calls[2][1].body)).composition_plan;
    expect(plan.chunks[0].conditioning_ref.range).toEqual({ start_ms: 10000, end_ms: 20000 });
  });
  it("does not fall back to sending the whole file on a local decode failure", async () => {
    const fetch = successfulFetch();
    vi.stubGlobal("fetch", fetch);
    await expect(runElevenLabsAudioTask(input(music, "reference_music", {
      archetypeInput: { reference_audio_urls: ["data:audio/wav;base64,AAAA"] },
    }))).rejects.toThrow("未上传原曲");
    expect(fetch).not.toHaveBeenCalled();
  });
  it("distinguishes an upload rejection from a rejected generation without resending or reflecting private data", async () => {
    const fetch = successfulFetch();
    vi.stubGlobal("fetch", fetch);
    fetch.mockImplementationOnce(async () => Response.json({ detail: { code: "invalid_audio", message: "Bad file reference.wav" } }, { status: 400 }));
    const upload = runElevenLabsAudioTask(input());
    await expect(upload).rejects.toThrow("HTTP 400（invalid_audio）：[music_upload]");
    await expect(upload).rejects.not.toThrow("reference.wav");
    expect(fetch).toHaveBeenCalledTimes(1);
    fetch.mockImplementationOnce(async () => Response.json({ song_id: "hidden-song" }));
    fetch.mockImplementationOnce(async () => Response.json({ detail: { code: "bad_composition_plan", message: "Rejected hidden-song piano private-lyrics" } }, { status: 400 }));
    const generate = runElevenLabsAudioTask(input(music, "reference_music", { music_lyrics: "private-lyrics" }));
    await expect(generate).rejects.toThrow("HTTP 400（bad_composition_plan）：[music_generate]");
    await expect(generate).rejects.not.toThrow(/hidden-song|piano|private-lyrics/);
    expect(fetch).toHaveBeenCalledTimes(3);
  });
  it("isolates uploads by account and project and coalesces simultaneous uploads", async () => {
    const fetch = vi.fn(async (url: string) =>
      url.includes("/upload") ? Response.json({ song_id: "stored-song" }) : new Response(bytes),
    );
    vi.stubGlobal("fetch", fetch);
    await Promise.all([runElevenLabsAudioTask(input()), runElevenLabsAudioTask(input())]);
    expect(fetch.mock.calls.filter(([url]) => url.includes("/upload"))).toHaveLength(1);
    await runElevenLabsAudioTask({ ...input(), apiKey: "another-key" });
    await runElevenLabsAudioTask({ ...input(), projectId: "another-project" });
    expect(fetch.mock.calls.filter(([url]) => url.includes("/upload"))).toHaveLength(3);
    expect(
      fs.readFileSync(
        path.join(
          root,
          "p",
          ".oxlyc/elevenlabs-songs",
          fs.readdirSync(path.join(root, "p", ".oxlyc/elevenlabs-songs"))[0],
        ),
        "utf8",
      ),
    ).not.toContain("configured-key");
  });
  it("keeps the original prefix and suffix around a replacement and splits long chunks within official limits", () => {
    const plan = buildElevenMusicPlan(
      "inpaint",
      { audio_start_seconds: 10, audio_end_seconds: 140 },
      "piano",
      180000,
      "original",
    );
    expect(plan.chunks[0]).toEqual({ song_id: "original", range: { start_ms: 0, end_ms: 10000 } });
    expect(plan.chunks.at(-1)).toEqual({ song_id: "original", range: { start_ms: 140000, end_ms: 180000 } });
    expect(plan.chunks.slice(1, -1).map((c) => c.duration_ms)).toEqual([65000, 65000]);
    const reference = buildElevenMusicPlan("reference_music", { music_length_ms: 121000 }, "piano", 60000, "original");
    expect(reference.chunks.map((c) => c.duration_ms)).toEqual([60500, 60500]);
    expect(reference.chunks[1]).not.toHaveProperty("conditioning_ref");
  });
  it("decodes a real ZIP and saves each stem with a distinct name, without extracting archive paths", async () => {
    const zip = zipSync({ "../vocals.mp3": bytes, "folder/instrumental.mp3": bytes });
    const fetch = vi.fn(async () => new Response(zip, { headers: { "content-type": "application/zip" } }));
    vi.stubGlobal("fetch", fetch);
    const result = await runElevenLabsAudioTask(
      input({ id: "elevenlabs-stem-separation", name: "分轨", capability: "stems" }, "stems", {
        stem_variation_id: "two_stems_v1",
      }),
    );
    expect(result.assets.map((a) => a.assetName)).toEqual(["vocals.mp3", "instrumental.mp3"]);
    expect(result.assets.every((a) => a.type === "audio")).toBe(true);
    expect(() => decodeElevenStems(zipSync({ "only.mp3": bytes }))).toThrow("不完整");
  });
  it("does not retry an ambiguous paid upload and does not forward keys to changed origins", async () => {
    const fetch = vi.fn(async () => {
      throw new Error("network");
    });
    vi.stubGlobal("fetch", fetch);
    await expect(runElevenLabsAudioTask(input())).rejects.toThrow("不会自动重发");
    expect(fetch).toHaveBeenCalledTimes(1);
    await expect(
      runElevenLabsAudioTask({ ...input(), vendor: { ...input().vendor, baseUrlHint: "https://other.example" } }),
    ).rejects.toThrow("官方接入地址");
    expect(fetch).toHaveBeenCalledTimes(1);
  });
});
