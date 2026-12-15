// Pure JSON shared by the renderer, catalog and task runner. No account information in project nodes.
import { sourceText } from "../i18n/uiText";

type Data = Record<string, unknown>;
type Kind = "image" | "video" | "audio";
type Value = string | number | boolean;
type TaskKind = "text_to_image" | "image_edit" | "text_to_video" | "image_to_video" | "text_to_audio";
type Control = {
  key: string;
  label: string;
  type: "select" | "number" | "boolean" | "text";
  options: { label: string; value: string | number }[];
  defaultValue?: Value;
  min?: number;
  max?: number;
  step?: number;
  optional?: boolean;
};
type Mode = { id: string; min: number; max: number; params: Control[]; maxPrompt?: number };
export type TapnowModel = { name: string; kind: Kind; modes: Mode[] };
const row = (v: unknown): Data => (v && typeof v === "object" && !Array.isArray(v) ? (v as Data) : {});
const numeric = (v: unknown): v is number => typeof v === "number" && Number.isFinite(v);
const labels: Record<string, string> = {
  aspect_ratio: sourceText("tapnowAspectRatio"),
  resolution: sourceText("tapnowResolution"),
  quality: "质量",
  duration: sourceText("tapnowDuration"),
  generate_audio: "生成音频",
  count: sourceText("tapnowCount"),
  voice: sourceText("voice"),
  lyrics: sourceText("tapnowLyrics"),
  stability: sourceText("stability"),
  speech_rate: "语速",
  pitch_rate: sourceText("tapnowPitch"),
  loudness_rate: sourceText("tapnowVolume"),
  loop: sourceText("tapnowLoop"),
  prompt_influence: sourceText("tapnowPromptInfluence"),
  thinking_level: sourceText("tapnowThinking"),
  enable_google_search: sourceText("tapnowWebSearch"),
  enable_image_search: sourceText("tapnowImageSearch"),
  stylize: sourceText("stylization"),
  chaos: sourceText("variation"),
  weird: sourceText("tapnowWeirdness"),
  background: sourceText("background"),
  output_format: sourceText("outputFormat"),
};
const names: Record<string, string> = {
  text: "文生图",
  reference: sourceText("tapnowReference"),
  text_to_video: "文生视频",
  image_to_video: sourceText("firstFrame"),
  first_last_frame: "首尾帧",
  speech: sourceText("tapnowNarration"),
  dialogue: sourceText("tapnowDialogue"),
  music: sourceText("tapnowMusic"),
  song: sourceText("tapnowSong"),
  sound_effect: sourceText("soundEffect"),
};
const isName = (v: unknown): v is string => typeof v === "string" && /^[a-zA-Z0-9][a-zA-Z0-9 _.+/-]{0,99}$/.test(v);
export const tapnowModelKey = (model: Pick<TapnowModel, "name" | "kind">) =>
  "tapnow-" + model.kind + "-" + encodeURIComponent(model.name);
export function modelSummary(value: unknown) {
  const { name, kind, tools } = row(value);
  if (
    !isName(name) ||
    (kind !== "image" && kind !== "audio" && kind !== "video") ||
    !Array.isArray(tools) ||
    !tools.includes("create_" + kind)
  )
    return null;
  return { name, kind: kind as Kind };
}

function controls(parameters: Data, tool: string, properties: Data): Control[] {
  const result: Control[] = [];
  for (const [key, raw] of Object.entries(parameters)) {
    const p = row(raw),
      spec = row(properties[key]);
    if (
      !Object.hasOwn(labels, key) ||
      !Object.hasOwn(properties, key) ||
      p.from_image ||
      (Array.isArray(p.tools) && !p.tools.includes(tool))
    )
      continue;
    const type = p.type || spec.type;
    const base = { key, label: labels[key] };
    if (type === "boolean") {
      result.push({ ...base, type, options: [], defaultValue: p.default === true });
      continue;
    }
    let values = Array.isArray(p.values)
      ? p.values.filter(
          (v): v is string | number =>
            (numeric(v) || (typeof v === "string" && v.length <= 100)) &&
            (!Array.isArray(spec.enum) || spec.enum.includes(v)),
        )
      : [];
    // SVG/GIF require different inputs and handling. Only advertise supported raster formats.
    if (key === "output_format") values = values.filter((v) => ["png", "jpeg"].includes(String(v)));
    if (key === "count" && numeric(p.min) && numeric(p.max) && p.min === 1 && Number.isInteger(p.max) && p.max <= 20)
      values = Array.from({ length: p.max }, (_, i) => i + 1);
    if (values.length) {
      if (values.length > 512) continue;
      result.push({
        ...base,
        type: "select",
        options: values.map((value) => ({ label: String(value), value })),
        defaultValue: values.find((v) => v === p.default) ?? values[0],
      });
    } else if ((type === "integer" || type === "number") && numeric(p.min) && numeric(p.max) && p.min <= p.max) {
      result.push({
        ...base,
        type: "number",
        options: [],
        min: p.min,
        max: p.max,
        step: type === "integer" ? 1 : 0.01,
        ...(numeric(p.default) ? { defaultValue: p.default } : { optional: true }),
      });
    } else if (key === "lyrics") result.push({ ...base, type: "text", options: [], optional: true });
  }
  return result;
}

/** Intersect the model-specific modes with what this account's live create and upload tools support. */
export function parseTapnowDetail(value: unknown, properties: Data, uploadImages: boolean): TapnowModel | null {
  const summary = modelSummary(value);
  if (!summary) return null;
  const { kind, name } = summary,
    data = row(value),
    tool = "create_" + kind;
  const modelEnum = row(properties.model).enum;
  if (!properties.prompt || !properties.model || (Array.isArray(modelEnum) && !modelEnum.includes(name))) return null;
  const limit = row(properties.image_ids).maxItems;
  const maxImages = uploadImages && properties.image_ids ? Math.min(numeric(limit) ? limit : 20, 50) : 0;
  const modes: Mode[] = [];
  if (kind === "image") {
    const params = controls(row(data.parameters), tool, properties);
    const max = Math.min(maxImages, numeric(data.reference_images_max) ? data.reference_images_max : 0);
    modes.push({ id: "text", min: 0, max: 0, params });
    if (max > 0) modes.push({ id: "reference", min: 1, max, params });
  } else {
    const available = row(properties.mode).enum;
    for (const id of Array.isArray(data.modes) ? data.modes : []) {
      if (typeof id !== "string" || !Object.hasOwn(names, id) || !Array.isArray(available) || !available.includes(id))
        continue;
      const detail = row(row(data.mode_details)[id]),
        images = row(detail.images);
      if (!detail.parameters || Number(row(detail.videos).min) > 0 || Number(row(detail.audios).min) > 0) continue;
      const min =
        id === "first_last_frame"
          ? 2
          : Math.max(id === "reference" || id === "image_to_video" ? 1 : 0, Number(images.min ?? 0));
      const max = Math.min(maxImages, Number(images.max ?? 0));
      if (!Number.isInteger(min) || !Number.isInteger(max) || min > max) continue;
      modes.push({
        id,
        min,
        max,
        params: controls(row(detail.parameters), tool, properties),
        ...(numeric(detail.prompt_max_length) ? { maxPrompt: detail.prompt_max_length } : {}),
      });
    }
  }
  return modes.length ? { name, kind, modes } : null;
}

export function selectedTapnowModel(key: string, meta: unknown): TapnowModel | null {
  const m = row(row(meta).tapnowModel);
  if (
    !isName(m.name) ||
    !["image", "video", "audio"].includes(String(m.kind)) ||
    !Array.isArray(m.modes) ||
    !m.modes.length ||
    !m.modes.every(
      (mode) =>
        mode &&
        Object.hasOwn(names, mode.id) &&
        Array.isArray(mode.params) &&
        mode.params.every((p: Control) => p && Object.hasOwn(labels, p.key) && Array.isArray(p.options)),
    )
  )
    return null;
  return tapnowModelKey(m as TapnowModel) === key ? (m as TapnowModel) : null;
}

function modeSlots(mode: Mode) {
  if (!mode.max) return [];
  if (mode.id === "first_last_frame")
    return [
      { kind: "first_frame" as const, label: sourceText("firstFrame"), inputKey: "tapnow_first", min: 1, max: 1 },
      { kind: "last_frame" as const, label: sourceText("lastFrame"), inputKey: "tapnow_last", min: 1, max: 1 },
    ];
  if (mode.id === "image_to_video")
    return [
      { kind: "first_frame" as const, label: sourceText("firstFrame"), inputKey: "tapnow_first", min: 1, max: 1 },
    ];
  return [
    {
      kind: "image_ref" as const,
      label: sourceText("referenceImage"),
      inputKey: "tapnow_images",
      min: mode.min,
      max: mode.max,
      asArray: true,
    },
  ];
}
function intent(mode: Mode, kind: Kind) {
  if (!mode.min) return "text" as const;
  if (kind === "image") return "edit" as const;
  if (mode.id === "first_last_frame") return "firstlast" as const;
  return mode.id === "image_to_video" ? ("single" as const) : ("character" as const);
}
export function tapnowArchetype(key: string, meta: unknown) {
  const model = selectedTapnowModel(key, meta);
  if (!model) return null;
  const task: TaskKind =
    model.kind === "image" ? "text_to_image" : model.kind === "audio" ? "text_to_audio" : "text_to_video";
  const modes = model.modes.map((mode) => ({
    id: mode.id,
    intent: intent(mode, model.kind),
    vendorTerm: names[mode.id],
    hint: sourceText("tapnowCostHint"),
    promptRequired: true,
    slots: modeSlots(mode),
    params: mode.params,
    fixedParams: { tapnow_mode: mode.id },
    transportTaskKind: (mode.min ? (model.kind === "image" ? "image_edit" : "image_to_video") : task) as TaskKind,
  }));
  return {
    id: "tapnow:" + key,
    family: "tapnow:" + key,
    label: model.name,
    kind: model.kind,
    identifierPatterns: [key],
    modes,
    defaultModeId: modes[0].id,
    transportTaskKind: task,
  };
}
