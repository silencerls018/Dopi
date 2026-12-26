import type { GenerationCanvasEdge, GenerationCanvasNode } from '../model/generationCanvasTypes'
import { mediaResultRatio, normalizeAspectRatioToWH, readNodeAspectRatio } from '../../../../electron/shared/canvasMediaGeometry'

export {
  ASPECT_RATIO_KEYS, mediaResultRatio, normalizeAspectRatioToWH, parseAspectRatioValue, readFiniteNumber, readNodeAspectRatio,
} from '../../../../electron/shared/canvasMediaGeometry'

/** 常用比例的展示优先序（2026-07-17 用户拍板：常用的排最上，16:9 领头）。不在表内的保持声明序殿后。 */
export const COMMON_RATIO_ORDER: readonly string[] = [
  "16:9", "9:16", "1:1", "4:3", "3:4", "3:2", "2:3", "21:9", "9:21", "2:1", "1:2", "6:11",
];

/**
 * 比例选项排序键：auto/adaptive 这类「自动」语义恒最前（-1，它是所有下拉的默认惯例位），
 * 常用表内按表序，未知比例排最后（大数，调用方用稳定排序保持声明相对序）。
 */
export function commonRatioSortKey(rawValue: string, rawLabel: string): number {
  const AUTO_LIKE = /^(auto|adaptive|自动|智能)$/i;
  if (AUTO_LIKE.test(rawValue.trim()) || AUTO_LIKE.test(rawLabel.trim())) return -1;
  const wh = normalizeAspectRatioToWH(rawValue) ?? normalizeAspectRatioToWH(rawLabel);
  if (!wh) return COMMON_RATIO_ORDER.length + 1;
  const idx = COMMON_RATIO_ORDER.indexOf(wh);
  return idx >= 0 ? idx : COMMON_RATIO_ORDER.length;
}

/**
 * 视频默认比例（2026-07-17 用户拍板）：首选 16:9；仅当**已连接的输入图全部为竖构图**（ratio<1，
 * 至少一个可读）才默认 9:16。输入一个都读不出（未连/素材无比例）→ 16:9。
 */
export function preferredVideoAspect(inputRatios: readonly number[]): "16:9" | "9:16" {
  const readable = inputRatios.filter((r) => Number.isFinite(r) && r > 0);
  if (readable.length > 0 && readable.every((r) => r < 1)) return "9:16";
  return "16:9";
}

/** 实际输出优先于下次生成的设置。导入的素材可能只有解码时测得的宽高。 */
export function sourceMediaAspectRatio(node: GenerationCanvasNode): number | null {
  return mediaResultRatio(node) ?? readNodeAspectRatio(node)
}

/** 采集节点已连接输入（首帧/尾帧/参考）的上游比例（可读的）。供 preferredVideoAspect 用。 */
const INPUT_EDGE_MODES = new Set<string>(["first_frame", "last_frame", "reference", "character_ref"]);
export function collectInputAspectRatios(
  nodeId: string,
  edges: readonly GenerationCanvasEdge[],
  nodes: readonly GenerationCanvasNode[],
): number[] {
  return edges
    .filter((e) => e.target === nodeId && INPUT_EDGE_MODES.has(e.mode ?? "reference"))
    .map((e) => nodes.find((n) => n.id === e.source))
    .filter((n): n is GenerationCanvasNode => Boolean(n))
    .map(sourceMediaAspectRatio)
    .filter((r): r is number => r !== null);
}
