import type { JsonRecord } from "../jsonUtils";
import { toUrlList } from "./dreaminaInputFiles";
import type { TapnowModel } from "./tapnowSchema";
import { isRequestedRatioControl } from "./requestedImageRatio";

type Control = TapnowModel["modes"][number]["params"][number];
function typedValue(p: Control, value: unknown) {
  if (value === undefined || value === null || value === "") return p.defaultValue;
  if (p.type === "select") {
    const found = p.options.find((o) => String(o.value) === String(value));
    if (found) return found.value;
  } else if (p.type === "boolean") {
    if (value === false || value === "false") return false;
    if (value === true || value === "true") return true;
  } else if (p.type === "number") {
    const number = Number(value);
    if (
      Number.isFinite(number) &&
      (p.step !== 1 || Number.isInteger(number)) &&
      number >= (p.min ?? -Infinity) &&
      number <= (p.max ?? Infinity)
    )
      return number;
  } else if (typeof value === "string" && value.length <= 3000) return value;
  throw new Error("TapNow 不支持当前的「" + p.label + "」值，请重新选择。");
}

/** All non-media arguments come from the selected catalog mode, never from an arbitrary MCP request. */
export function tapnowArguments(model: TapnowModel, prompt: string, params: JsonRecord) {
  if (!prompt.trim()) throw new Error("请输入 TapNow 生成描述。");
  const imageRefs = toUrlList(params.tapnow_images);
  const first = toUrlList(params.tapnow_first),
    last = toUrlList(params.tapnow_last);
  const frames = [...first, ...last];
  const generic = toUrlList(params.reference_images);
  const image = frames.length ? frames : imageRefs.length ? imageRefs : generic;
  if (
    (frames.length && imageRefs.length) ||
    first.length > 1 ||
    last.length > 1 ||
    generic.some((url) => !image.includes(url))
  )
    throw new Error("TapNow 参考图与首尾帧不匹配，请检查已连接的图片。");
  if (
    toUrlList([
      params.tapnow_videos,
      params.tapnow_audios,
      params.reference_video_urls,
      params.reference_audio_urls,
      params.source_video_url,
    ]).length
  )
    throw new Error("当前 TapNow 连接只支持上传参考图片，请移除视频或音频参考。");
  const inferred = model.kind === "image" ? "reference" : image.length === 1 ? "image_to_video" : "reference";
  const id = params.tapnow_mode || (image.length ? inferred : model.modes[0]?.id);
  const mode = model.modes.find((m) => m.id === id);
  if (!mode) throw new Error("TapNow 生成模式已变更，请刷新并重新选择模型。");
  if (
    image.length < mode.min ||
    image.length > mode.max ||
    (id === "first_last_frame" && (!first.length || !last.length)) ||
    (id !== "first_last_frame" && last.length)
  )
    throw new Error("TapNow 参考图数量或顺序不符合当前模式，请检查首尾帧和参考图。");
  if (prompt.length > (mode.maxPrompt ?? 20000)) throw new Error("提示词超过 TapNow 当前模式允许的长度。");
  const args: JsonRecord = { model: model.name, prompt };
  if (model.kind !== "image") args.mode = mode.id;
  for (const p of mode.params) {
    const raw = params[p.key];
    const value = isRequestedRatioControl(model.kind, p, raw) ? raw : typedValue(p, raw);
    if (value !== undefined) args[p.key] = value;
  }
  return { tool: "create_" + model.kind, args, refs: { image, video: [], audio: [] } };
}
