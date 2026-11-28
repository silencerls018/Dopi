import fs from "node:fs";

import { projectBoardContext } from "./projectBoard";
import { listAllKanbanTasks, type PromptExportCliOptions } from "./promptExportRuntime";
import type { CrewKanbanTaskRow } from "./crewContractTypes";

const SUPPORTED_ROLES = new Set(["cinematographer", "gaffer", "screenwriter", "production-designer"]);
const REVISION_WORDS = /(?:修改|改(?:一下|成|掉|为|动|了)?|优化|调整|换(?:一下|成|掉|个|一套)?|重做|重新设计|上一版|刚才那版|再改|再调|再优化|revise|modify|adjust|change|redo|rework|previous version)/i;
const SCENE_CODE = /(?:\d+\s*[-–—.]\s*\d+|第\s*[一二三四五六七八九十百千\d]+\s*场|场次\s*[一二三四五六七八九十百千\d]+|SCENE\s+\d+)/i;
const MAX_CONTEXT_LENGTH = 120_000;

export type DepartmentRevisionScene = {
  code: string;
  title: string;
  heading: string;
};

export type DepartmentRevisionTaskReference = {
  taskId: string;
  label: string;
  title: string;
  context: string;
};

export type DepartmentRevisionScopeInput = {
  projectId: string;
  roleId: string;
  userRequest: string;
  currentScene: DepartmentRevisionScene | null;
};

export type DepartmentRevisionScopeResult =
  | { ok: true; decision: "not_applicable" }
  | { ok: true; decision: "current"; currentSceneLabel: string; task?: DepartmentRevisionTaskReference }
  | {
      ok: true;
      decision: "ambiguous";
      currentSceneLabel: string;
      previousTask: DepartmentRevisionTaskReference;
    }
  | { ok: false; error: string };

export type DepartmentRevisionScopeOptions = PromptExportCliOptions & {
  listTasks?: (options: PromptExportCliOptions) => Promise<unknown[]>;
};

function canonicalRole(roleId: string): string {
  const role = roleId.trim().toLowerCase();
  return role === "art-director" ? "production-designer" : role;
}

function text(value: unknown): string {
  return typeof value === "string" ? value.trim() : "";
}

function normalizedSceneCode(value: string): string {
  return value.replace(/\s+/g, "").replace(/[–—.]/g, "-").toLowerCase();
}

function normalizedLabel(value: string): string {
  return value
    .replace(/^\s*(?:\d+\s*[-–—.]\s*\d+|第\s*[一二三四五六七八九十百千\d]+\s*场|场次\s*[一二三四五六七八九十百千\d]+|SCENE\s+\d+)\s*(?:[：:]\s*)?/i, "")
    .replace(/[\s\p{P}\p{S}]+/gu, "")
    .toLowerCase();
}

function sceneCodeFrom(value: string): string {
  return normalizedSceneCode(value.match(SCENE_CODE)?.[0] || "");
}

function structuredSceneValues(body: string): string[] {
  return body
    .split(/\r?\n/)
    .flatMap((line) => {
      const match = line.match(/^\s*(?:scene_(?:id|code|ref)|场次)\s*:\s*["']?(.+?)["']?\s*$/i);
      return match?.[1] ? [match[1].trim()] : [];
    });
}

function taskMatchesScene(task: CrewKanbanTaskRow, scene: DepartmentRevisionScene): boolean {
  const title = text(task.title);
  const body = text(task.body);
  const wantedCode = normalizedSceneCode(scene.code || sceneCodeFrom(scene.heading) || sceneCodeFrom(scene.title));
  if (wantedCode) {
    const taskCodes = [sceneCodeFrom(title), ...structuredSceneValues(body).map(sceneCodeFrom)].filter(Boolean);
    if (taskCodes.includes(wantedCode)) return true;
  }
  const labels = [scene.title, scene.heading]
    .map(normalizedLabel)
    .filter((label) => label.length >= 3);
  if (labels.length === 0) return false;
  const taskText = normalizedLabel(`${title}\n${structuredSceneValues(body).join("\n")}`);
  if (taskText.length < 3) return false;
  return labels.some((label) => taskText.includes(label) || label.includes(taskText));
}

function taskLabel(task: CrewKanbanTaskRow): string {
  const title = text(task.title);
  const code = title.match(SCENE_CODE)?.[0]?.replace(/\s+/g, "") || "";
  if (code) return code;
  const structured = structuredSceneValues(text(task.body))[0];
  if (structured) return structured.replace(/^['"]|['"]$/g, "");
  return title
    .replace(/^.*?(?:handoff|生图|方案)\s*[：:]\s*/i, "")
    .replace(/[（(]\s*CUT-[^)）]+[)）].*$/i, "")
    .trim() || title || task.id;
}

function taskReference(task: CrewKanbanTaskRow): DepartmentRevisionTaskReference {
  const body = text(task.body);
  const result = text(task.result);
  const context = [
    body && `【原部门任务要求】\n${body}`,
    result && `【原部门已完成方案】\n${result}`,
  ]
    .filter(Boolean)
    .join("\n\n")
    .slice(0, MAX_CONTEXT_LENGTH);
  return {
    taskId: task.id,
    label: taskLabel(task),
    title: text(task.title) || task.id,
    context,
  };
}

function completedDepartmentTasks(tasks: readonly CrewKanbanTaskRow[], roleId: string): CrewKanbanTaskRow[] {
  const role = canonicalRole(roleId);
  return tasks
    .filter((task) => {
      const status = text(task.status).toLowerCase();
      return canonicalRole(text(task.assignee)) === role && ["done", "archived"].includes(status) && text(task.result);
    })
    .sort((left, right) => Number(right.completed_at || 0) - Number(left.completed_at || 0));
}

export function classifyDepartmentRevisionScope(
  tasks: readonly CrewKanbanTaskRow[],
  input: DepartmentRevisionScopeInput,
): DepartmentRevisionScopeResult {
  const role = canonicalRole(input.roleId);
  if (!SUPPORTED_ROLES.has(role) || !input.currentScene || !REVISION_WORDS.test(input.userRequest)) {
    return { ok: true, decision: "not_applicable" };
  }
  // 用户明确写出场次编号时，以用户原话为准；本 guard 只处理“这场 / 当前”造成的歧义。
  if (SCENE_CODE.test(input.userRequest)) return { ok: true, decision: "not_applicable" };

  const currentScene = input.currentScene;
  const completed = completedDepartmentTasks(tasks, role);
  const currentSceneLabel = currentScene.title || currentScene.heading || currentScene.code;
  const currentTask = completed.find((task) => taskMatchesScene(task, currentScene));
  if (currentTask) {
    return { ok: true, decision: "current", currentSceneLabel, task: taskReference(currentTask) };
  }
  const previousTask = completed[0];
  if (!previousTask) return { ok: true, decision: "current", currentSceneLabel };
  return {
    ok: true,
    decision: "ambiguous",
    currentSceneLabel,
    previousTask: taskReference(previousTask),
  };
}

export async function resolveDepartmentRevisionScope(
  input: DepartmentRevisionScopeInput,
  options: DepartmentRevisionScopeOptions = {},
): Promise<DepartmentRevisionScopeResult> {
  const role = canonicalRole(input.roleId);
  if (
    !SUPPORTED_ROLES.has(role) ||
    !input.currentScene ||
    !REVISION_WORDS.test(input.userRequest) ||
    SCENE_CODE.test(input.userRequest)
  ) {
    return { ok: true, decision: "not_applicable" };
  }
  if (!input.projectId.trim() || input.projectId === "local") return { ok: true, decision: "not_applicable" };
  const board = projectBoardContext(input.projectId, { homeDir: options.homeDir });
  if (!board.boardId || board.boardId === "default") return { ok: true, decision: "not_applicable" };
  if (!fs.existsSync(board.databasePath) && !options.listTasks) {
    return classifyDepartmentRevisionScope([], input);
  }
  const cliOptions: PromptExportCliOptions = {
    ...options,
    env: { ...(options.env ?? process.env), HERMES_KANBAN_DB: board.databasePath },
  };
  try {
    const rows = await (options.listTasks ?? listAllKanbanTasks)(cliOptions);
    return classifyDepartmentRevisionScope(rows as CrewKanbanTaskRow[], input);
  } catch (error) {
    return { ok: false, error: `无法核对当前场次的部门成果：${error instanceof Error ? error.message : String(error)}` };
  }
}
