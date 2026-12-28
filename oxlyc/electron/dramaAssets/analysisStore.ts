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
import type { AttachmentScriptRef, CanvasScriptRef } from "./analysisSource";

export type AnalysisTask = ProjectAnalysisSummary & {
  version: 1;
  projectId: string;
  skillId: string;
  skillVersion: string;
  skillSha: string;
  promptSkillId?: string;
  writingDeferred?: boolean;
  bound?: import("../shared/dramaSkill").BoundWritingSkill;
  profile: PromptProfile;
  rules: string;
  materials: { path: string; text: string }[];
  attachments: CanvasAssistantAttachment[];
  units: BreakdownUnit[];
  isWhole: boolean;
  sourceRef?: CanvasScriptRef | AttachmentScriptRef;
  designs?: import('./analysisDesign').AnalysisDesign[];
  designBrief?: string;
  existingRaw?: RawProject;
  confirmedAssets?: Array<{ name: string; prompt?: string; reference?: string; roleKey?: string; subject?: string }>;
  projectDirectory?: ReturnType<typeof import("../shared/drama/originalBreakdownMerge").priorDirectory>;
  receipts: Record<string, string>;
  submissions?: Record<string, RawProject>;
  failedUnit?: { unitId: string; payload: RawProject; error: string };
  lastUnitRepair?: { unitId: string; digest: string };
  failedFinal?: { payload: RawProject; error: string };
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
export function requireAnalysis(root: string, id: string, taskId: unknown) {
  const task = readAnalysisTask(root, id, taskId);
  if (!task) throw new Error("当前项目找不到这项分析任务");
  return task;
}
function displayLabel(value: string) {
  return value.length > 160 ? value.slice(0, 160) + "…" : value;
}
export function summary(t: AnalysisTask): ProjectAnalysisSummary {
  const { taskId, status, mode, scope, scriptTitle, promptSource, total, completed, revision, updatedAt, error } = t;
  return {
    taskId,
    status,
    mode,
    scope: displayLabel(scope),
    scriptTitle,
    promptSource,
    total,
    completed,
    revision,
    updatedAt,
    ...(status === "collecting" && (t.failedFinal
      ? { finalReviewError: t.failedFinal.error }
      : t.units[completed] && { nextUnitLabel: displayLabel(t.units[completed].label) })),
    ...(error && { error }),
    ...(t.promptFile && { promptFile: t.promptFile }),
  };
}
// A single script can be submitted as one unit and retried as several. Task IDs
// intentionally preserve that distinction. Only group unambiguous full retries
// for display, without persisting a link or changing either submission.
function fullAttemptKey(task: AnalysisTask) {
  const { sourceRef, profile, skillSha, scope, units } = task;
  if (task.mode !== "full" || !task.isWhole || !sourceRef || !scope || !skillSha || !profile || task.writingDeferred ||
      (profile.mode === "external" && !profile.fingerprint) ||
      units.some(unit => typeof unit.text !== "string" || !unit.text.trim())) return;
  const source = "attachmentUrl" in sourceRef
    ? ["attachment", sourceRef.attachmentUrl, sourceRef.textSha256]
    : ["canvas", sourceRef.sourceCanvasId, sourceRef.sourceNodeId];
  if (!source.every(Boolean) || !units.length) return;
  const text = createHash("sha256");
  for (const unit of units) text.update(unit.text.replace(/\s+/gu, ""));
  return digest([source, task.designs?.map(item => [item.url, item.checksum]), task.designBrief,
    scope, task.skillId, skillSha, task.promptSkillId, profile.promptSkillId,
    profile.mode, profile.source, profile.fingerprint, task.rules, text.digest("hex")]);
}

type ListEntry = { stamp: string; summary: ProjectAnalysisSummary; attemptKey?: string };
const cache = new Map<string, ListEntry>();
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
      if (old?.stamp === stamp) return old;
      const task = readAnalysisTask(root, projectId, name.slice(0, -5))!;
      const item = { stamp, summary: summary(task), attemptKey: fullAttemptKey(task) };
      if (cache.size > 512) cache.clear();
      cache.set(file, item);
      return item;
    })
    .sort((a, b) => b.summary.updatedAt - a.summary.updatedAt);
  if (!tasks.length) return [];
  const applied = readDramaDocument(root, projectId).document?.appliedAnalysisTasks;
  const imported = new Set(Array.isArray(applied) ? applied : []);
  const published = new Map<string, ProjectAnalysisSummary>();
  return tasks.map(({ summary: task, attemptKey }) => {
    if (imported.has(task.taskId)) {
      if (attemptKey && task.status === "ready" && task.completed === task.total && !published.has(attemptKey))
        published.set(attemptKey, task);
      return { ...task, status: "published" as const };
    }
    const newer = attemptKey && published.get(attemptKey);
    if (newer && task.status === "collecting" && newer.updatedAt > task.updatedAt)
      return { ...task, supersededByTaskId: newer.taskId };
    return task;
  });
}

// MCP sessions and renderer IPC share this main process. Serialize read/merge/render/save per project.
const running = new Map<string, Promise<unknown>>();
export function hasActiveAnalysisWrite(root: string): boolean { return running.has(root); }
export async function withAnalysisLock<T>(root: string, action: () => Promise<T>): Promise<T> {
  const work = (running.get(root) || Promise.resolve()).catch(() => {}).then(action);
  running.set(root, work);
  try {
    return await work;
  } finally {
    if (running.get(root) === work) running.delete(root);
  }
}
