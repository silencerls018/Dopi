import { apiSecret, elevenRequest, elevenScope, ElevenConnectionError, withElevenWork, type ElevenAccess } from "./catalog/elevenAccess";
import { elevenLabsCredential } from "./catalog/elevenLabsCatalog";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { createHash } from "node:crypto";
import { execFile } from "node:child_process";
import { decodeElevenTracks, parseElevenMusicOutput } from "./elevenMusicOutput";
import { buildElevenVideoForm } from "./elevenMusicVideo";
import { referenceAudioFormats, renderMusicReference } from "./elevenMusicReference";
import { ensureExecutable } from "./export/ensureExecutable";
import { musicInput, musicOutputOptions } from "./catalog/elevenMusicOptions";
import { elevenLabsHttpError } from "./catalog/elevenLabsErrors";
import { readOxlycLocalAsset } from "./assets/localAssetFile";
import { parseDataUrl } from "./assets/assetBytes";
import { hardenedFetch } from "./hardenedFetch";
import { probeMediaMetadata } from "./export/mediaProbe";
import { resolveProjectRelativePath } from "./projects/repository";
import { writeJsonFileAtomic } from "./jsonFile";
import { importLocalFile } from "./assets/localFileImport";
import { taskTemplateParams } from "./catalog/taskParams";
import { ELEVENLABS_ORIGIN, ELEVENLABS_VENDOR, elevenLabsArchetype, elevenLabsPurpose, record } from "./catalog/elevenLabsSchema";
import { buildElevenMusicPlan, elevenAudioMode } from "./catalog/elevenLabsMusicPlan";
import type { AudioTaskInput } from "./audioTaskRunner";
import type { TaskResult } from "./runtime";

const MAX_FILE = 100 * 1024 * 1024; // Oxlyc memory bound; not an asserted provider limit.
const MAX_RESPONSE = 300 * 1024 * 1024;
const songUploads = new Map<string, Promise<string>>();
const hash = (value: string | Uint8Array) => createHash("sha256").update(value).digest("hex");

async function boundedBytes(response: Response, limit: number, onBytes?: (delta: number) => void): Promise<Buffer> {
  if (Number(response.headers.get("content-length")) > limit) {
    await response.body?.cancel();
    throw new Error("音频文件超过本地处理大小上限。");
  }
  const reader = response.body?.getReader();
  if (!reader) throw new Error("ElevenLabs 返回了空文件。");
  let size = 0;
  const parts: Uint8Array[] = [];
  try {
    while (true) {
      const next = await reader.read();
      if (next.done) break;
      size += next.value.length;
      if (size > limit) throw new Error("音频文件超过本地处理大小上限。");
      parts.push(next.value);
      onBytes?.(next.value.byteLength);
    }
  } catch (error) {
    await reader.cancel().catch(() => {});
    throw error;
  } finally {
    reader.releaseLock();
  }
  if (!size) throw new Error("ElevenLabs 返回了空文件。");
  return Buffer.concat(parts);
}

function privateAudioFields(body: FormData | Record<string, unknown>): string[] {
  if (body instanceof FormData) return Array.from(body.values(), value => typeof value === "string" ? value : value.name);
  const values = new Set<string>();
  function visit(value: unknown) {
    if (typeof value === "string" && value) values.add(value);
    if (value && typeof value === "object") Object.values(value).forEach(visit);
  }
  [body.text, body.prompt, body.composition_plan, body.finetune_id].forEach(visit);
  return [...values].sort((a, b) => b.length - a.length);
}

async function post(apiKey: ElevenAccess, endpoint: string, body: FormData | Record<string, unknown>): Promise<Response> {
  let response: Response;
  try {
    response = await elevenRequest(apiKey, endpoint, {
      method: "POST",
      redirect: "error",
      signal: AbortSignal.timeout(20 * 60_000),
      headers: body instanceof FormData ? {} : { "Content-Type": "application/json" },
      body: body instanceof FormData ? body : JSON.stringify(body),
    });
  } catch (error) {
    if (error instanceof ElevenConnectionError) throw error;
    // Never expose transport details or provider credentials to task logs.
    // eslint-disable-next-line preserve-caught-error
    throw new Error(
      "ElevenLabs 请求结果未确认，可能已经计费。请先到官网核对任务与额度，再决定是否重新执行；本次不会自动重发。",
    );
  }
  if (!response.ok) {
    // Retain the provider's reason and trace ID. Never persist the request, echoed dialogue or filenames.
    const payload: unknown = await response.json().catch(() => null);
    const privateInputs = privateAudioFields(body);
    const route = endpoint.split("?")[0];
    const voice = /^\/v1\/(?:text-to-speech|speech-to-speech)\/([\w-]+)/.exec(endpoint)?.[1];
    throw new Error(elevenLabsHttpError(response.status, payload, [apiSecret(apiKey), voice || "", ...privateInputs], {
      requestId: response.headers.get("request-id") || response.headers.get("x-request-id"),
      stage: route === "/v1/music/upload" ? "music_upload" : route.startsWith("/v1/music") && !route.endsWith("/stem-separation") ? "music_generate" : undefined,
    }));
  }
  return response;
}

type ReferenceInput = { projectId: string; apiKey: ElevenAccess; prompt: string; params: Record<string, unknown> };
type SourceAudio = { bytes: Uint8Array; contentType: string; fileName: string; durationMs: number; referenceClip?: boolean; cachedSongId?: string };
async function sourceAudio(url: string, reference?: ReferenceInput): Promise<SourceAudio> {
  const local = readOxlycLocalAsset(url);
  const audio =
    local ||
    (url.startsWith("data:")
      ? { ...parseDataUrl(url), fileName: "source.audio" }
      : /^https?:\/\//i.test(url)
        ? {
            ...(await hardenedFetch(url, {
              timeoutMs: 60000,
              maxBytes: MAX_FILE,
              allowContentTypes: ["audio/", "video/", "application/octet-stream"],
            })),
            fileName: "source.audio",
          }
        : null);
  if (!audio?.bytes.length || audio.bytes.length > MAX_FILE)
    throw new Error("请选择有效音频；Dopi 单文件处理上限为 100 MB。");
  const folder = fs.mkdtempSync(path.join(os.tmpdir(), "oxlyc-eleven-audio-"));
  const temporary = path.join(folder, "source.audio");
  try {
    fs.writeFileSync(temporary, audio.bytes);
    const metadata = await probeMediaMetadata(temporary, {
      runProcess: (command, args) =>
        new Promise((resolve, reject) => {
          ensureExecutable(command);
          execFile(
            command,
            ["-protocol_whitelist", "file", ...(reference ? ["-format_whitelist", referenceAudioFormats] : []), ...args],
            { windowsHide: true, timeout: 15000, maxBuffer: 2 * 1024 * 1024 },
            (error, stdout, stderr) => (error ? reject(error) : resolve({ code: 0, stdout, stderr })),
          );
        }),
    });
    if (!metadata.hasAudio || !metadata.durationSeconds || !Number.isFinite(metadata.durationSeconds))
      throw new Error("无法确认音频时长，请先转换为有效的 MP3 或 WAV。");
    const durationMs = Math.floor(metadata.durationSeconds * 1000);
    let cachedSongId: string | undefined;
    if (reference) {
      const { projectId, apiKey, params, prompt } = reference;
      const plan = buildElevenMusicPlan("reference_music", params, prompt, durationMs, "validation");
      // Older projects, prior generations and plan extraction can already have a full track ID.
      // Refer to its original timeline without resending audio or charging for a new upload.
      cachedSongId = songCache(projectId, apiKey, audio.bytes).get();
      if (!cachedSongId) {
        const selection = record(record(plan.chunks[0].conditioning_ref).range);
        const clip = await renderMusicReference(temporary, Number(selection.start_ms), Number(selection.end_ms));
        return { ...clip, referenceClip: true };
      }
    }
    return {
      bytes: audio.bytes,
      contentType: audio.contentType || "application/octet-stream",
      fileName: path.basename(audio.fileName || "source.audio"),
      durationMs, cachedSongId,
    };
  } finally {
    fs.unlinkSync(temporary);
    fs.rmdirSync(folder);
  }
}

function audioForm(audio: SourceAudio, key: string): FormData {
  const form = new FormData();
  form.append(key, new Blob([Uint8Array.from(audio.bytes)], { type: audio.contentType }), audio.fileName);
  return form;
}
function songCache(projectId: string, apiKey: ElevenAccess, bytes: Uint8Array) {
  const key = hash(`${hash(elevenScope(apiKey))}:${hash(bytes)}`);
  const file = resolveProjectRelativePath(projectId, `.oxlyc/elevenlabs-songs/${key}.json`);
  return {
    file,
    get: () => {
      try {
        const value = record(JSON.parse(fs.readFileSync(file, "utf8")));
        return typeof value.songId === "string" && value.songId.length <= 100 ? value.songId : "";
      } catch {
        return "";
      }
    },
    set: (songId: string) => {
      fs.mkdirSync(path.dirname(file), { recursive: true });
      writeJsonFileAtomic(file, { songId });
    },
  };
}
async function storedSong(projectId: string, apiKey: ElevenAccess, audio: SourceAudio): Promise<string> {
  const cache = songCache(projectId, apiKey, audio.bytes),
    existing = cache.get();
  if (existing) return existing;
  const pending = songUploads.get(cache.file);
  if (pending) return pending;
  const upload = (async () => {
    const response = record(await (await post(apiKey, "/v1/music/upload", audioForm(audio, "file"))).json());
    const songId = typeof response.song_id === "string" ? response.song_id : "";
    if (!songId || songId.length > 100) throw new Error("音乐已上传但未收到音乐编号，请先到官网核对；不要重复上传。");
    cache.set(songId); // Save before generation so a later failure does not charge another upload.
    return songId;
  })().finally(() => songUploads.delete(cache.file));
  songUploads.set(cache.file, upload);
  return upload;
}

export function decodeElevenStems(bytes: Uint8Array) {
  return decodeElevenTracks(bytes, "mp3_44100_128");
}

const extracting = new Map<string, Promise<Record<string, unknown>>>();
async function extractSong(projectId: string, apiKey: ElevenAccess, audio: SourceAudio, model: string) {
  const cache = songCache(projectId, apiKey, audio.bytes);
  const file = cache.file + "." + model + ".analysis.json";
  try {
    const saved = record(JSON.parse(fs.readFileSync(file, "utf8")));
    if (saved.song_id) return saved;
  } catch {
    /* No previous extraction in this project. */
  }
  const pending = extracting.get(file);
  if (pending) return pending;
  const extract = (async () => {
    const form = audioForm(audio, "file");
    form.append("extract_composition_plan", model);
    form.append("with_timestamps", "true");
    form.append("with_waveform_visual", "true");
    const response = await post(apiKey, "/v1/music/upload", form);
    const data = record(JSON.parse((await boundedBytes(response, 4 * 1024 * 1024)).toString("utf8")));
    const { song_id, composition_plan, words_timestamps, waveform_visual } = data;
    if (typeof song_id !== "string" || !song_id || song_id.length > 100)
      throw new Error("未收到原曲编号，请先检查官网上传记录。");
    cache.set(song_id);
    const info = { song_id, composition_plan, words_timestamps, waveform_visual };
    writeJsonFileAtomic(file, info);
    return info;
  })().finally(() => extracting.delete(file));
  extracting.set(file, extract);
  return extract;
}

export async function runElevenLabsAudioTask(input: AudioTaskInput): Promise<TaskResult> {
  return withElevenWork(() => executeElevenTask(input));
}

async function executeElevenTask(input: AudioTaskInput): Promise<TaskResult> {
  const { request, model, projectId, taskId, kind } = input;
  const apiKey = input.vendor.elevenCli ? elevenLabsCredential() : input.apiKey;
  if (input.vendor.elevenCli && typeof apiKey === "string") throw new Error("ElevenLabs 接入已更改，请重新提交。");
  if (input.vendor.key !== ELEVENLABS_VENDOR || new URL(input.vendor.baseUrlHint || ELEVENLABS_ORIGIN).origin !== ELEVENLABS_ORIGIN)
    throw new Error("ElevenLabs 原生音频流程只支持官方接入地址。");
  if (!apiKey || (typeof apiKey === "string" && !apiKey.trim())) throw new Error("API key missing: elevenlabs");
  const capability = elevenLabsPurpose(model.meta);
  if (!capability) throw new Error("模型缺少 ElevenLabs 能力信息，请刷新模型。");
  const mode = elevenAudioMode(request.extras, capability),
    params = taskTemplateParams(request);
  const selected = elevenLabsArchetype(model.modelKey, model.meta)?.modes.find((m) => m.id === mode);
  if (!selected) throw new Error("当前模型不支持所选音频模式，请重新选择。");
  const music = capability === "music" || mode === "stems";
  const output = music ? musicOutputOptions(mode, model.modelKey, params) : undefined;
  const format = output?.format ?? String(params.output_format || "mp3_44100_128");
  if (!music && !["mp3_44100_128", "mp3_44100_192", "wav_44100"].includes(format))
    throw new Error("请选择支持的音频输出格式。");
  const query = output?.query ?? "?output_format=" + encodeURIComponent(format);
  let response: Response, audio: SourceAudio | undefined, expectedMs: number | undefined;
  if (selected.slots.some((slot) => slot.kind === "audio_ref")) {
    const refs = params.reference_audio_urls;
    if (!Array.isArray(refs) || refs.length !== 1 || typeof refs[0] !== "string")
      throw new Error("请连接或上传一个输入音频；每次只能处理一个。");
    audio = await sourceAudio(refs[0], mode === "reference_music" ? { projectId, apiKey, params, prompt: request.prompt } : undefined);
    if (mode === "extract_music") {
      const info = await extractSong(projectId, apiKey, audio, model.modelKey);
      return {
        id: taskId,
        kind,
        status: "succeeded",
        assets: [{ type: "audio", url: refs[0], assetName: audio.fileName, durationSeconds: audio.durationMs / 1000 }],
        raw: { elevenLabsMode: mode, songId: info.song_id, musicDetails: info },
      };
    }
  }
  if (mode === "conversion") {
    if (audio!.durationMs > 300000 || audio!.bytes.length > 50 * 1024 * 1024)
      throw new Error("声音转换的输入不能超过 5 分钟或 50 MB。");
    const voice = String(params.voice_id || "");
    if (!/^[\w-]+$/.test(voice)) throw new Error("请先选择一个目标音色。");
    const form = audioForm(audio!, "audio");
    form.append("model_id", model.modelKey);
    form.append("remove_background_noise", String(params.remove_background_noise === true));
    response = await post(apiKey, `/v1/speech-to-speech/${encodeURIComponent(voice)}${query}`, form);
  } else if (mode === "stems") {
    const variation = String(params.stem_variation_id || "six_stems_v1");
    if (!["two_stems_v1", "six_stems_v1"].includes(variation)) throw new Error("请选择 2 轨或 6 轨分离。");
    const form = audioForm(audio!, "file");
    form.append("stem_variation_id", variation);
    expectedMs = audio!.durationMs;
    if (output?.options.sign_with_c2pa) form.append("sign_with_c2pa", "true");
    response = await post(apiKey, "/v1/music/stem-separation" + query, form);
  } else if (mode === "video_music") {
    const form = await buildElevenVideoForm(params.reference_video_urls, params, request.prompt, model.modelKey);
    expectedMs = form.durationMs;
    for (const [key, value] of Object.entries(output!.options)) form.append(key, String(value));
    response = await post(apiKey, "/v1/music/video-to-music" + query, form);
  } else if (mode === "reference_music" || mode === "inpaint") {
    const source = audio!;
    const planParams = source.referenceClip
      ? { ...params, audio_start_seconds: 0, audio_end_seconds: source.durationMs / 1000 }
      : params;
    const plan = buildElevenMusicPlan(mode, planParams, request.prompt, source.durationMs, "validation");
    expectedMs = plan.chunks.reduce(
      (ms, c) => ms + Number(c.duration_ms ?? Number(record(c.range).end_ms) - Number(record(c.range).start_ms)),
      0,
    );
    const songId = source.cachedSongId || await storedSong(projectId, apiKey, source);
    response = await post(apiKey, output!.endpoint + query, {
      model_id: model.modelKey,
      ...output!.options,
      composition_plan: buildElevenMusicPlan(mode, planParams, request.prompt, source.durationMs, songId),
    });
  } else if (capability === "music") {
    const input = musicInput(mode, model.modelKey, params, request.prompt);
    expectedMs = input.expectedMs;
    response = await post(apiKey, output!.endpoint + query, {
      model_id: model.modelKey,
      ...output!.options,
      ...input.body,
    });
  } else {
    const voice = String(params.voice_id || "");
    if (!/^[\w-]+$/.test(voice) || !request.prompt.trim()) throw new Error("请填写台词并选择音色。");
    response = await post(apiKey, `/v1/text-to-speech/${encodeURIComponent(voice)}${query}`, {
      model_id: model.modelKey,
      text: request.prompt,
      ...(["eleven_v4", "eleven_v4_turbo"].includes(model.modelKey)
        ? {
            voice_settings: {
              stability: Number(params.stability ?? 0.5),
              similarity_boost: Number(params.similarity_boost ?? 0.75),
            },
          }
        : {}),
    });
  }
  const bytes = await boundedBytes(response, MAX_RESPONSE, music ? input.onBytes : undefined);
  const mime = response.headers.get("content-type") || "";
  const contentType = mime.split(";")[0];
  const separateTracks = mode === "video_music" && params.separate_tracks === true;
  const split = mode === "stems" || separateTracks;
  if (!music && contentType && !contentType.startsWith("audio/") && contentType !== "application/octet-stream")
    throw new Error("ElevenLabs 返回的不是音频文件。");
  const songId = response.headers.get("song-id");
  const parsed = output && !split ? parseElevenMusicOutput(bytes, mime, format, output.responseMode, expectedMs) : null;
  if (parsed && songId && songId.length <= 100 && output?.options.store_for_inpainting === true)
    songCache(projectId, apiKey, parsed.bytes).set(songId);
  const ext = parsed?.extension ?? (format.startsWith("wav") ? "wav" : "mp3");
  const tracks = split
    ? decodeElevenTracks(bytes, format, expectedMs)
    : [
        {
          name: mode + "-" + taskId + "." + ext,
          bytes: parsed?.bytes ?? bytes,
          contentType:
            parsed?.contentType ??
            (contentType.startsWith("audio/") ? contentType : format.startsWith("wav") ? "audio/wav" : "audio/mpeg"),
        },
      ];
  if (split && tracks.length !== (separateTracks || params.stem_variation_id === "two_stems_v1" ? 2 : 6))
    throw new Error("分轨结果数量与所选方式不一致，请先核对官网结果。");
  const assets: TaskResult["assets"] = [];
  for (const track of tracks) {
    const saved = (await importLocalFile({
      projectId,
      bytes: Uint8Array.from(track.bytes).buffer,
      contentType: track.contentType,
      fileName: track.name,
      kind: "generated",
    })) as { id?: string; name?: string; data?: { url?: string } };
    if (!saved.data?.url) throw new Error("音频结果保存失败，请核对项目存储空间。");
    assets.push({
      type: "audio",
      url: saved.data.url,
      assetId: saved.id,
      assetName: split ? track.name : saved.name,
      ...(mode === "conversion" && audio
        ? { durationSeconds: audio.durationMs / 1000 }
        : expectedMs && mode !== "music"
          ? { durationSeconds: expectedMs / 1000 }
          : {}),
    });
  }
  return {
    id: taskId,
    kind,
    status: "succeeded",
    assets,
    raw: {
      elevenLabsMode: mode,
      ...(separateTracks ? { separateTracks } : {}),
      ...(parsed?.details ? { musicDetails: parsed.details } : {}),
      ...(songId && output?.options.store_for_inpainting === true ? { storedForEditing: true } : {}),
      ...(songId ? { songId } : {}),
    },
  };
}
