import fs from "node:fs";
import { createHash } from "node:crypto";
import { CanvasOperationRejected } from "../shared/canvasOperationRejected";
import { readJsonFile } from "../jsonFile";
import { readProject } from "../projects/repository";
import { extractScriptNodeText } from "../shared/scriptNodeText";
import { applyBlockingReference, blockingShotKeys, parseBlockingShotNumberKey, sceneBlockingCueKey } from "../shared/blockingShot";
import { blockingShotSequence } from "../shared/blockingShotOrder";
import { shotCueWriteBlockReason } from "../shared/shotCueWriteBlockReason";
import { resolveWorkspaceRelativePath } from "../workspace/workspacePaths";

export type CanvasScriptRef = { sourceCanvasId: string; sourceNodeId: string };
export type AnalysisAttachmentSource = {
  attachmentId: string; attachmentUrl: string; title: string; script: string; assertActive: () => void;
  designs?: import('./analysisDesign').AnalysisDesign[];
  designBrief?: string;
};
export type AttachmentScriptRef = { attachmentUrl: string; textSha256: string; fullScript?: string };
type Candidate = CanvasScriptRef & { canvasName: string; title: string };
type Source = { title: string; script: string; ref?: CanvasScriptRef };
const textSha256 = (script: string) => createHash("sha256").update(script).digest("hex");
export class AnalysisSourceMissingError extends CanvasOperationRejected {
  constructor(message: string) { super(message, 'analysis_source_missing') }
}

export function selectAttachedAnalysisSource(args: Record<string, unknown>, attachment?: AnalysisAttachmentSource) {
  if (!attachment || !attachment.attachmentId || args.attachmentId !== attachment.attachmentId)
    throw new CanvasOperationRejected("请选择本次画布对话可读取的剧本附件。", "analysis_source_missing");
  if (args.sourceCanvasId !== undefined || args.sourceNodeId !== undefined) throw new CanvasOperationRejected("请只选择一个剧本来源。", "analysis_source_missing");
  attachment.assertActive();
  const { title, script, attachmentUrl } = attachment;
  const ref: AttachmentScriptRef = { attachmentUrl, textSha256: textSha256(script) };
  return { title, script, ref };
}
type Node = { id?: string; kind?: string; title?: string; contentJson?: unknown; prompt?: string; meta?: Record<string,unknown>; shotIndex?: number; derivedFrom?: string; regeneratedFrom?: string; locked?: boolean; status?: string };
type Snapshot = { nodes?: Node[] };
type Canvas = { id: string; name?: string; snapshot?: Snapshot };
type Project = {
  id: string;
  name?: string;
  payload?: {
    workbenchDocument?: { title?: string; contentJson?: unknown };
    generationCanvas?: Snapshot;
    generationCanvases?: Canvas[];
  };
};

function loadProject(root: string, id: string) {
  const file = resolveWorkspaceRelativePath(root, ".oxlyc/project.json");
  const project = (fs.existsSync(file) ? readJsonFile(file) : readProject(id)) as Project | null;
  if (project?.id !== id) throw new Error("剧本所属项目已变化，请重新打开项目");
  return project;
}

/** IDs of the scene plan's actual A/B image drafts, excluding per-shot diagrams. */
export function blockingPlanDraftNodes(root: string, projectId: string, canvasId: string, sceneId: string) {
  const payload = loadProject(root, projectId).payload;
  const canvas = payload?.generationCanvases?.find(row => row.id === canvasId);
  const snapshot = canvas?.snapshot ?? (!payload?.generationCanvases?.length && canvasId === 'canvas-1-1'
    ? payload?.generationCanvas : undefined);
  return (snapshot?.nodes ?? []).flatMap<{ nodeId: string; slot: 'A' | 'B' }>(node => {
    const slot = node.meta?.sceneBlockingSlot;
    return node.id && node.kind === 'image' && !node.meta?.blockingForVideoNodeId &&
      node.meta?.sceneBlockingSceneId === sceneId && (slot === 'A' || slot === 'B')
      ? [{ nodeId: node.id, slot }] : [];
  });
}

/** Resolve historical keys within their own scene. Numbers reserved before nodes exist remain scene-scoped. */
export function readBlockingShotDirectory(root: string, projectId: string, canvasId: string | undefined, sceneId: string, unlinked = false) {
  const payload = loadProject(root, projectId).payload;
  const canvases = payload?.generationCanvases?.length
    ? payload.generationCanvases
    : [{ id: "canvas-1-1", name: "1-1", snapshot: payload?.generationCanvas }];
  const matches = unlinked ? [] : canvases.filter(canvas => canvasId ? canvas.id === canvasId : canvas.name === sceneId);
  const target = matches.length === 1 ? matches[0] : undefined;
  const nodes = (target?.snapshot?.nodes || []).filter((node): node is Node & { id: string } => node.kind === 'video' && !!node.id);
  const entries = blockingShotSequence(nodes, sceneId).flatMap(({ shot: node, previous, next }) => {
    const keys = blockingShotKeys(node, nodes, sceneId);
    if (!keys.length) return [];
    const draft = node.meta?.sceneDraftKey;
    const cueWriteBlockReason = shotCueWriteBlockReason(node);
    return [{ nodeId: node.id, shotKey: typeof draft === 'string' && keys.includes(draft) ? draft : node.id,
      title: node.title, previousNodeId: previous?.id, nextNodeId: next?.id,
      ...(cueWriteBlockReason && { cueWriteBlockReason, nodeStatus: node.status || 'idle' }),
      cue: node.prompt && applyBlockingReference(node.prompt, '').slice(0, 350), keys }];
  });
  function lookup(key: string, historical = false): string[] {
    if (key === sceneBlockingCueKey) return [key];
    const direct = entries.find(shot => shot.nodeId === key);
    if (direct) return direct.keys;
    const matching = entries.filter(shot => shot.keys.includes(key));
    if (matching.length === 1) return matching[0].keys;
    if (matching.length > 1) {
      const ancestors = matching.filter(candidate => matching.every(shot => shot.keys.includes(candidate.nodeId)));
      return ancestors.length === 1 ? ancestors[0].keys : [];
    }
    // The public lookup key may be a duplicated title/number which the safe aliases omit.
    if (nodes.some(node => blockingShotKeys(node, [node]).includes(key))) return [];
    if (parseBlockingShotNumberKey(key)) return [key];
    if (canvases.some(canvas => canvas !== target && canvas.snapshot?.nodes?.some(n => n.id === key || n.meta?.sceneDraftKey === key || n.title?.trim() === key))) return [];
    return historical && !nodes.length && matches.length <= 1 ? [key] : [];
  }
  const shotNode = (keys: string[]) => nodes.find(node => node.id === keys[0]);
  const eligible = new Set(entries.map(shot => shot.nodeId));
  return { entries, lookup, shotNode, sceneNodes: nodes.filter(node => eligible.has(node.id)) };
}

/** Return only this scene's persisted shot identities and a short cue for assigning stages. */
export function readBlockingShots(root: string, projectId: string, canvasId: string | undefined, sceneId: string, offset: number) {
  const { entries } = readBlockingShotDirectory(root, projectId, canvasId, sceneId);
  const page = entries.slice(offset, offset + 50);
  return { entries: page, total: entries.length, nextOffset: offset + page.length < entries.length ? offset + page.length : null };
}
function documentText(value: unknown) {
  return extractScriptNodeText(typeof value === "string" ? JSON.parse(value) : value).trim();
}
function projectDocument(project: Project): Source {
  const doc = project.payload?.workbenchDocument;
  return { title: doc?.title || project.name || "项目剧本", script: documentText(doc?.contentJson) };
}

function canvasSources(project: Project, canvasId?: string, nodeId?: string) {
  const payload = project.payload;
  const canvases = payload?.generationCanvases?.length
    ? payload.generationCanvases
    : [{ id: "canvas-1-1", name: "1-1", snapshot: payload?.generationCanvas }];
  const matches: { candidate: Candidate; script: string }[] = [];
  for (const canvas of canvases) {
    if (!canvas.id || (canvasId && canvas.id !== canvasId)) continue;
    for (const node of canvas.snapshot?.nodes || []) {
      if (!node?.id || node.kind !== "text" || (nodeId && node.id !== nodeId)) continue;
      // Legacy text nodes stored their body in prompt. An explicitly emptied rich-text document stays empty.
      const script = node.contentJson == null ? node.prompt?.trim() : documentText(node.contentJson);
      if (script)
        matches.push({
          candidate: {
            sourceCanvasId: canvas.id,
            sourceNodeId: node.id,
            canvasName: canvas.name || canvas.id,
            title: node.title || "文字节点",
          },
          script,
        });
    }
  }
  return matches;
}

export function selectAnalysisSource(
  root: string,
  id: string,
  args: Record<string, unknown>,
): Source | { sources: (Candidate & { preview: string })[] } {
  const project = loadProject(root, id);
  for (const key of ["sourceCanvasId", "sourceNodeId"] as const) {
    if (args[key] !== undefined && (typeof args[key] !== "string" || !args[key].trim()))
      throw new Error("画布或文字节点编号无效");
  }
  const nodeId = args.sourceNodeId as string | undefined;
  const canvasId =
    (args.sourceCanvasId as string | undefined) ??
    (nodeId && typeof args.expectedCanvasId === "string" ? args.expectedCanvasId : undefined);
  if (!canvasId && !nodeId) {
    const doc = projectDocument(project);
    if (doc.script) return doc;
  }
  const matches = canvasSources(project, canvasId, nodeId);
  if (!matches.length) {
    if (canvasId || nodeId) throw new CanvasOperationRejected("指定画布或文字节点没有可读剧本，请核对项目中的来源。", "analysis_source_missing");
    throw new AnalysisSourceMissingError("当前项目的剧本正文为空，画布也没有带正文的文字节点。可在创作区保存剧本，或在全剧资产库导入文件。");
  }
  if (matches.length > 1)
    return {
      sources: matches.map(({ candidate, script }) => ({ ...candidate, preview: script.slice(0, 100) })),
    };
  const {
    candidate: { sourceCanvasId, sourceNodeId, canvasName, title },
    script,
  } = matches[0];
  return { title: canvasName + " · " + title, script, ref: { sourceCanvasId, sourceNodeId } };
}

/** Imports must re-read the same source even after a different script appears in the editor or canvas. */
export function readBoundAnalysisSource(root: string, id: string, ref?: CanvasScriptRef | AttachmentScriptRef, units?: { text: string }[]) {
  const project = loadProject(root, id);
  const payload = project.payload;
  const canvases = payload?.generationCanvases?.length
    ? payload.generationCanvases.map(c => ({ ...c, name: c.name || c.id }))
    : [{ id: "canvas-1-1", name: "1-1", snapshot: payload?.generationCanvas }];
  if (ref && "attachmentUrl" in ref) {
    // Whole-document tasks already store the exact upload text in their units.
    const snapshot = ref.fullScript ?? units?.map(unit => unit.text).join("");
    if (typeof snapshot !== "string" || textSha256(snapshot) !== ref.textSha256)
      throw new Error("分析任务中的剧本附件原文与记录不一致，请重新从附件开始分析。");
    return { script: snapshot, canvases };
  }
  if (!ref) {
    const doc = projectDocument(project);
    if (!doc.script) throw new Error("原项目剧本已清空，请按最新正文重新分析。");
    return { script: doc.script, canvases };
  }
  const matches = canvasSources(project, ref.sourceCanvasId, ref.sourceNodeId);
  if (matches.length !== 1) throw new Error("原文字节点已删除、清空或无法唯一定位，请重新选择来源。");
  return { script: matches[0].script, canvases };
}
