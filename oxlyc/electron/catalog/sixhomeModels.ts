import { SIXHOME_DEFAULT_MODEL_KEY, SIXHOME_MODELS, type SixhomeModel } from "./sixhomeContract";
import { SIXHOME_IMAGE_MODELS, type SixhomeImageModel } from "./sixhomeImageContract";

export type SixhomeCatalogModel =
  | (SixhomeModel & { kind: "video" })
  | (SixhomeImageModel & { kind: "image" });
export type SixhomeKind = SixhomeCatalogModel["kind"];

function object(value: unknown): Record<string, unknown> {
  return value && typeof value === "object" && !Array.isArray(value) ? value as Record<string, unknown> : {};
}

function options(value: unknown): string[] {
  if (!Array.isArray(value) || value.length > 180) return [];
  const parsed = value.map(item => typeof item === "number" || typeof item === "string" ? String(item).trim() : "");
  return [...new Set(parsed.filter(item => /^[\w.:/+-]{1,48}$/.test(item)))];
}

/** 官网下拉、目录和旧画布快照走同一份校验。只保留提交所需的名称和选项。 */
export function normalizeSixhomeModel(kind: SixhomeKind, value: unknown): SixhomeCatalogModel | null {
  const row = object(value);
  const key = row.modelKey;
  if (typeof key !== "string" || !/^[\w][\w./:+-]{0,149}$/.test(key) || key === "sixhome") return null;
  const name = typeof row.name === "string" && row.name.trim() ? row.name.trim().slice(0, 160) : key;
  const qualities = options(row.qualities);
  const aspectRatios = options(row.aspectRatios);
  if (!qualities.length || !aspectRatios.length) return null;
  const common = { modelKey: key, name, qualities, aspectRatios };
  if (kind === "image") {
    const detailLevels = options(row.detailLevels);
    return { ...common, kind, detailLevels };
  }
  const durations = options(row.durations)
    .map(d => Number(d.replace(/s$/i, ""))).filter(d => Number.isInteger(d) && d > 0 && d <= 3600);
  if (!durations.length) return null;
  const images = Number(row.imageCap);
  const imageCap = Number.isInteger(images) && images > 0 && images <= 100 ? images : undefined;
  const cap = Number(row.audioCap ?? NaN);
  return { ...common, kind, durations, imageCap, audioCap: Number.isInteger(cap) && cap >= 0 && cap <= 10 ? cap : 10 };
}

export function syncedSixhomeModel(modelKey: unknown, meta: unknown): SixhomeCatalogModel | null {
  const row = object(object(meta).sixhomeModel);
  if (row.modelKey !== modelKey || (row.kind !== "image" && row.kind !== "video")) return null;
  return normalizeSixhomeModel(row.kind, row);
}

/** 旧节点的 params.model 可能是上一次选中的模型。以目录行标识为准，未知键不能转发到默认付费模型。 */
export function sixhomeVideoSubmissionModel(context: Record<string, unknown>, parameterKey: unknown): SixhomeModel {
  const key = String(context.modelKey ?? "").trim() || String(parameterKey ?? "").trim() || SIXHOME_DEFAULT_MODEL_KEY;
  const current = syncedSixhomeModel(key, context.meta);
  if (current?.kind === "video") return current;
  const builtin = SIXHOME_MODELS.find(model => model.modelKey === key);
  if (!builtin) throw new Error("未识别所选 6home 视频模型，请同步模型后重新选择。");
  return builtin;
}

export function builtinSixhomeModel(kind: SixhomeKind, key: string) {
  return (kind === "image" ? SIXHOME_IMAGE_MODELS : SIXHOME_MODELS).find(model => model.modelKey === key);
}
