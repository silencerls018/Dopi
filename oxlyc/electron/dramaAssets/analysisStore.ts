import fs from "node:fs";
import path from "node:path";
import { createHash } from "node:crypto";
import { readJsonFile, writeJsonFileAtomic } from "../jsonFile";
import { resolveWorkspaceRelativePath } from "../workspace/workspacePaths";
import { importDramaMasterTable } from '../shared/drama/model';
import { renderDramaPromptMarkdown } from '../shared/drama/promptMarkdown';
import { saveDramaPromptFile } from './promptFile';
import { readDramaDocument } from "./libraryStore";
import type { ProjectAnalysisSummary } from "../shared/drama/projectAnalysis";
import type { BreakdownUnit } from "../shared/drama/originalBreakdownUnits";
import type { RawProject, PromptProfile } from "../shared/drama/originalBreakdownMerge";
import type { CanvasAssistantAttachment } from "../shared/canvasAttachments";
import type { CanvasScriptRef } from "./analysisSource";

export type AnalysisTask = ProjectAnalysisSummary & {
  version: 1;
  projectId: string;
  skillId: string;
  skillVersion: string;
  skillSha: string;
  promptSkillId?: string;
  bound?: import("../shared/dramaSkill").BoundWritingSkill;
  profile: PromptProfile;
  rules: string;
  materials: { path: string; text: string }[];
  attachments: CanvasAssistantAttachment[];
  units: BreakdownUnit[];
  isWhole: boolean;
  sourceRef?: CanvasScriptRef;
  existingRaw?: RawProject;
  confirmedAssets?: Array<{ name: string; prompt?: string; reference?: string }>;
  projectDirectory?: ReturnType<typeof import("../shared/drama/originalBreakdownMerge").priorDirectory>;
  receipts: Record<string, string>;
  raw: RawProject | null;
  html?: string;
};
const folder = ".oxlyc/drama-analysis";
const taskIdPattern = /^[a-f0-9]{64}$/;
export const digest = (value: unknown) => createHash("sha256").update(JSON.stringify(value)).digest("hex");

function taskFile(root: string, id: unknown) {
  if (typeof id !== "string" || !taskIdPattern.test(id)) throw new Error("分析任务标识无效");
  return resolveWorkspaceRelativePath(root, folder + "/" + id + ".json");
}
export function readAnalysisTask(root: string, projectId: string, id: unknown): AnalysisTask | null {
  const file = taskFile(root, id);
  if (!fs.existsSync(file)) return null;
  const task = readJsonFile(file) as AnalysisTask;
  if (
    task.version !== 1 ||
    task.projectId !== projectId ||
    task.taskId !== id ||
    task.total !== task.units.length ||
    !Number.isSafeInteger(task.revision) ||
    !Number.isInteger(task.completed) ||
    task.completed < 0 ||
    task.completed > task.total
  ) {
    throw new Error("项目分析任务记录无效");
  }
  return task;
}
export function summary(t: AnalysisTask): ProjectAnalysisSummary {
  const { taskId, status, mode, scope, scriptTitle, promptSource, total, completed, revision, updatedAt, error } = t;
  return {
    taskId,
    status,
    mode,
    scope,
    scriptTitle,
    promptSource,
    total,
    completed,
    revision,
    updatedAt,
    ...(error && { error }),
    ...(t.promptFile && { promptFile: t.promptFile }),
  };
}
const cache = new Map<string, { stamp: string; summary: ProjectAnalysisSummary }>();
export function saveAnalysisTask(root: string, task: AnalysisTask) {
  const file = taskFile(root, task.taskId);
  if (task.raw && (task.status === "analysis" || task.status === "ready")) {
    try {
      const library = importDramaMasterTable(task.raw, undefined, task.status === "analysis");
      task.promptFile = saveDramaPromptFile(root, task.scriptTitle || task.scope, renderDramaPromptMarkdown(library), task.taskId);
    } catch (error) {
      task.promptFile = { error: error instanceof Error ? error.message : String(error) };
    }
  }
  task.revision++;
  task.updatedAt = Date.now();
  writeJsonFileAtomic(file, task);
  cache.delete(file);
}
export function listAnalysisTasks(root: string, projectId: string) {
  const dir = resolveWorkspaceRelativePath(root, folder);
  if (!fs.existsSync(dir)) return [];
  const tasks = fs
    .readdirSync(dir)
    .filter((n) => /^[a-f0-9]{64}\.json$/.test(n))
    .map((name) => {
      const file = path.join(dir, name);
      const stat = fs.statSync(file);
      const stamp = projectId + ":" + stat.mtimeMs + ":" + stat.size;
      const old = cache.get(file);
      if (old?.stamp === stamp) return old.summary;
      const item = summary(readAnalysisTask(root, projectId, name.slice(0, -5))!);
      if (cache.size > 512) cache.clear();
      cache.set(file, { stamp, summary: item });
      return item;
    })
    .sort((a, b) => b.updatedAt - a.updatedAt);
  if (!tasks.length) return tasks;
  const applied = readDramaDocument(root, projectId).document?.appliedAnalysisTasks;
  return tasks.map((task) =>
    Array.isArray(applied) && applied.includes(task.taskId) ? { ...task, status: "published" as const } : task,
  );
}

// MCP sessions and renderer IPC share this main process. Serialize read/merge/render/save per project.
const running = new Map<string, Promise<unknown>>();
export async function withAnalysisLock<T>(root: string, action: () => Promise<T>): Promise<T> {
  const work = (running.get(root) || Promise.resolve()).catch(() => {}).then(action);
  running.set(root, work);
  try {
    return await work;
  } finally {
    if (running.get(root) === work) running.delete(root);
  }
}
