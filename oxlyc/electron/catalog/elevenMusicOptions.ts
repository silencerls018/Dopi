import { musicDuration, buildArrangement } from "./elevenMusicArrangement";

export const MEDIA_FORMATS = [
  "mp3_44100_128",
  "mp3_44100_192",
  "mp3_44100_96",
  "mp3_44100_64",
  "mp3_44100_32",
  "mp3_24000_48",
  "mp3_22050_32",
  "opus_48000_192",
  "opus_48000_128",
  "opus_48000_96",
  "opus_48000_64",
  "opus_48000_32",
  "pcm_48000",
  "pcm_44100",
  "pcm_32000",
  "pcm_24000",
  "pcm_22050",
  "pcm_16000",
  "pcm_8000",
  "ulaw_8000",
  "alaw_8000",
];
export const MUSIC_FORMATS = [
  "auto",
  "mp3_48000_192",
  "mp3_48000_320",
  "mp3_48000_240",
  "mp3_48000_128",
  ...MEDIA_FORMATS,
];
export const responseEndpoints = {
  audio: "/v1/music",
  stream: "/v1/music/stream",
  detailed: "/v1/music/detailed",
  detailed_stream: "/v1/music/detailed/stream",
};
export type MusicResponse = keyof typeof responseEndpoints;
export const supportsEditing = (id: string) => ["music_v2", "music_v2_5"].includes(id);
export function musicOutputOptions(mode: string, model: string, p: Record<string, unknown>) {
  const video = mode === "video_music",
    stems = mode === "stems";
  if (mode === "extract_music") {
    if (p.music_private === true) throw new Error("原曲上传需要云端存储，请关闭零留存或切换创作方式。");
    return {
      format: "auto",
      responseMode: "audio" as const,
      endpoint: "/v1/music/upload",
      options: {} as Record<string, unknown>,
      query: "",
    };
  }
  const format = String(
    video ? (p.video_music_format ?? "mp3_44100_128") : (p.output_format ?? (stems ? "mp3_44100_128" : "auto")),
  );
  if (!(video || stems ? MEDIA_FORMATS : MUSIC_FORMATS).includes(format))
    throw new Error("请选择当前操作支持的音频格式。");
  const responseMode = (video || stems ? "audio" : (p.music_response ?? "audio")) as MusicResponse;
  if (typeof responseMode !== "string" || !Object.hasOwn(responseEndpoints, responseMode))
    throw new Error("请选择有效的音频返回方式。");
  const streaming = responseMode.includes("stream");
  const privateMode = p.music_private === true;
  if (privateMode && ["reference_music", "inpaint"].includes(mode))
    throw new Error("原曲上传需要云端存储，请关闭零留存或切换创作方式。");
  if (mode === "music" && p.music_auto_length && /^(pcm_|[ua]law_)/.test(format) && !responseMode.includes("detailed"))
    throw new Error("自动时长搭配原始采样音频时，请在返回内容中选择包含编曲详情的选项，以便识别声道。");
  if (video && p.separate_tracks && !p.add_sfx) throw new Error("请先开启生成音效，再选择分轨。");
  if (p.sign_with_c2pa === true && (streaming || !(format === "auto" || format.startsWith("mp3_"))))
    throw new Error("C2PA 签名只适用于非流式 MP3。");
  const options: Record<string, unknown> = {};
  if (p.sign_with_c2pa === true) options.sign_with_c2pa = true;
  if (!stems && p.finetune_id) {
    const id = String(p.finetune_id).trim(),
      strength = Number(p.finetune_strength ?? 1);
    if (!id || id.length > 100 || !(strength > 0 && strength <= 1)) throw new Error("请检查微调模型和强度。");
    Object.assign(options, { finetune_id: id, finetune_strength: strength });
  }
  if (!video && !stems) {
    if (supportsEditing(model) && !privateMode && p.store_for_inpainting !== false) options.store_for_inpainting = true;
    if (responseMode.includes("detailed")) {
      options.with_timestamps = p.with_timestamps !== false;
      options.with_waveform_visual = p.with_waveform_visual !== false;
    }
    if (mode !== "music" && p.music_seed !== "" && p.music_seed != null) {
      const seed = Number(p.music_seed);
      if (!Number.isInteger(seed) || seed < 0 || seed > 2147483647)
        throw new Error("随机种子须为 0–2147483647 的整数。");
      options.seed = seed;
    }
    if (mode === "arrange_music" && model === "music_v1" && !streaming)
      options.respect_sections_durations = p.respect_sections_durations !== false;
  }
  return {
    format,
    responseMode,
    endpoint: responseEndpoints[responseMode],
    options,
    query: "?output_format=" + format + (privateMode ? "&enable_logging=false" : ""),
  };
}
export function musicInput(mode: string, model: string, p: Record<string, unknown>, prompt: string) {
  if (mode === "arrange_music") {
    const composition_plan = buildArrangement(model, p.music_arrangement);
    const expectedMs = (composition_plan.chunks ?? composition_plan.sections).reduce(
      (ms, c) => ms + ("range" in c ? c.range.end_ms - c.range.start_ms : c.duration_ms),
      0,
    );
    return { body: { composition_plan }, expectedMs };
  }
  if (!prompt.trim() || prompt.length > 4100) throw new Error("配乐需填写不超过 4100 字的描述。");
  const expectedMs = p.music_auto_length === true ? undefined : musicDuration(p.music_length_ms ?? 30000);
  return {
    body: {
      prompt,
      ...(expectedMs ? { music_length_ms: expectedMs } : {}),
      force_instrumental: p.force_instrumental !== false,
    },
    expectedMs,
  };
}
