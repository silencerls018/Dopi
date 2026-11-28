// 6home 通道：把「节点的文件名」带给落盘环节。
//
// 为什么需要它（2026-11-01 用户要求）：6home 的成品 URL 自带的名字是**任务号**
// （如 9667_0_1793507967007.png）——落到项目里全叫这种，看不出是哪个镜头；
// 而画布上的节点叫「22 社区调解室」「36 城郊修车铺」。两边对不上号，
// 导片/交付时还得人工对一遍。用户要的是「真实文件名字 = 节点文件名字」。
//
// 节点名从项目画布里查（nodeId → node.title）：画布节点存在两处
// （payload.generationCanvas.nodes 与 payload.generationCanvases[].snapshot.nodes），
// 两处都查一遍，命中即止。查不到返回空串 → 调用方**不传**文件名 →
// 保持老行为（用厂商 URL 自带的名字），其他通道一字不变。

import { readProject } from "../projects/repository";
import type { JsonRecord } from "../jsonUtils";

export type SixhomeNodeMediaType = "image" | "video" | "audio" | "model3d";

/** 各媒体类型的落盘扩展名（6home 成品：图片 png / 视频 mp4）。 */
const SIXHOME_NODE_FILE_EXT: Record<SixhomeNodeMediaType, string> = {
  image: "png",
  video: "mp4",
  audio: "mp3",
  model3d: "glb",
};

/**
 * 节点标题 → 落盘文件名（纯函数，可单测）。
 *
 * - 标题自带扩展名（素材节点：「周向东.png」）→ 原样用（别把 .png 再补一个）。
 * - 标题没有扩展名（生成节点：「22 社区调解室」）→ 按媒体类型补一个。
 * - 标题为空 / 只有空白 → 空串（调用方据此不传文件名，走老行为）。
 */
export function sixhomeNodeFileName(title: string, mediaType: SixhomeNodeMediaType): string {
  const text = String(title || "").trim();
  if (!text) return "";
  return /\.[a-z0-9]{1,8}$/i.test(text) ? text : `${text}.${SIXHOME_NODE_FILE_EXT[mediaType]}`;
}

/** 画布里所有节点的标题表（nodeId → title）。读不到项目返回空表。 */
function collectNodeTitles(payload: JsonRecord): Map<string, string> {
  const titles = new Map<string, string>();
  const canvases: JsonRecord[] = [];
  const active = payload.generationCanvas;
  if (active && typeof active === "object") canvases.push(active as JsonRecord);
  const list = payload.generationCanvases;
  if (Array.isArray(list)) {
    for (const canvas of list) if (canvas && typeof canvas === "object") canvases.push(canvas as JsonRecord);
  }
  for (const canvas of canvases) {
    const snapshot = (canvas.snapshot ?? canvas) as JsonRecord;
    const nodes = snapshot.nodes;
    if (!Array.isArray(nodes)) continue;
    for (const node of nodes) {
      if (!node || typeof node !== "object") continue;
      const record = node as JsonRecord;
      const id = String(record.id ?? "").trim();
      const title = String(record.title ?? "").trim();
      if (id && title && !titles.has(id)) titles.set(id, title);
    }
  }
  return titles;
}

/** 项目 + 节点 id → 节点标题。查不到返回空串。 */
export function readSixhomeNodeTitle(projectId: string, nodeId: string): string {
  const pid = String(projectId || "").trim();
  const nid = String(nodeId || "").trim();
  if (!pid || !nid) return "";
  try {
    const record = readProject(pid) as { payload?: unknown } | null;
    const payload = (record?.payload ?? {}) as JsonRecord;
    return collectNodeTitles(payload).get(nid) ?? "";
  } catch {
    // 项目读不到（未打开 / 已删 / 迁移中）→ 当作没有节点名，走老行为。
    return "";
  }
}

/**
 * 从模板 context 里取节点 id（画布节点 → 落盘文件名的来源）。没有就返回空串。
 *
 * context.request.extras.nodeId 由画布发起生成时带上（见 catalogTaskActions 的
 * buildCatalogTaskRequest：extras.nodeId = node.id）。
 */
export function sixhomeNodeIdFromContext(context: JsonRecord | undefined): string {
  const request = (context?.request as JsonRecord | undefined) ?? {};
  const extras = (request.extras as JsonRecord | undefined) ?? {};
  return String(extras.nodeId ?? "").trim();
}

/**
 * 项目 + 节点 id → 落盘文件名（一步到位）。
 * 查不到节点 → 空串（调用方不传文件名）。
 */
export function resolveSixhomeNodeFileName(
  projectId: string,
  nodeId: string,
  mediaType: SixhomeNodeMediaType,
): string {
  return sixhomeNodeFileName(readSixhomeNodeTitle(projectId, nodeId), mediaType);
}
