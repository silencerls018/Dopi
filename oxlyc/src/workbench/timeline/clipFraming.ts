// Historical clip framing remains normalized when projects are loaded and saved.
export type ClipFit = 'contain' | 'cover'

export type ClipFraming = {
  /** contain=适应（整画面内缩、留白边）/ cover=填充（铺满、裁边）。基准 fit。 */
  fit: ClipFit
  /** 在基准 fit 之上的额外缩放倍数（1 = 原样）。绕中心缩放。 */
  scale: number
  /** 平移：帧宽的归一化分数（非像素，正=右）。stage 尺寸≠导出分辨率，钉死像素会跨分辨率漂移。 */
  offsetX: number
  /** 平移：帧高的归一化分数（正=下）。 */
  offsetY: number
}

export const DEFAULT_CLIP_FRAMING: ClipFraming = { fit: 'contain', scale: 1, offsetX: 0, offsetY: 0 }

// 与预览 clampPreviewScale 同步：缩放上下限 [0.25, 4]。
const SCALE_MIN = 0.25
const SCALE_MAX = 4

export function clampFramingScale(value: number): number {
  if (!Number.isFinite(value)) return 1
  return Math.max(SCALE_MIN, Math.min(SCALE_MAX, value))
}

function finiteOr(value: unknown, fallback: number): number {
  return typeof value === 'number' && Number.isFinite(value) ? value : fallback
}

/** 从 clip 读出完整 framing（缺省补默认、清洗非法值、缩放 clamp）。clip 只需带可选 framing。 */
export function resolveClipFraming(clip: { framing?: Partial<ClipFraming> } | undefined): ClipFraming {
  const framing = clip?.framing
  if (!framing) return { ...DEFAULT_CLIP_FRAMING }
  return {
    fit: framing.fit === 'cover' ? 'cover' : 'contain',
    scale: clampFramingScale(finiteOr(framing.scale, DEFAULT_CLIP_FRAMING.scale)),
    offsetX: finiteOr(framing.offsetX, DEFAULT_CLIP_FRAMING.offsetX),
    offsetY: finiteOr(framing.offsetY, DEFAULT_CLIP_FRAMING.offsetY),
  }
}
