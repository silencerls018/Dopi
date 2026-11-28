import fs from "node:fs";
import { readJsonFile } from "../jsonFile";
import { readProject } from "../projects/repository";
import { extractScriptNodeText } from "../shared/scriptNodeText";
import { resolveWorkspaceRelativePath } from "../workspace/workspacePaths";

export type CanvasScriptRef = { sourceCanvasId: string; sourceNodeId: string };
type Candidate = CanvasScriptRef & { canvasName: string; title: string };
type Source = { title: string; script: string; ref?: CanvasScriptRef };
type Node = { id?: string; kind?: string; title?: string; contentJson?: unknown; prompt?: string };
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
    throw new Error(
      canvasId || nodeId
        ? "指定画布或文字节点没有可读剧本，请核对项目中的来源。"
        : "当前项目的剧本正文为空，画布也没有带正文的文字节点。可在创作区保存剧本，或在全剧资产库导入文件。",
    );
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
export function readBoundAnalysisScript(root: string, id: string, ref?: CanvasScriptRef) {
  const project = loadProject(root, id);
  if (!ref) {
    const doc = projectDocument(project);
    if (!doc.script) throw new Error("原项目剧本已清空，请按最新正文重新分析。");
    return doc.script;
  }
  const matches = canvasSources(project, ref.sourceCanvasId, ref.sourceNodeId);
  if (matches.length !== 1) throw new Error("原文字节点已删除、清空或无法唯一定位，请重新选择来源。");
  return matches[0].script;
}
