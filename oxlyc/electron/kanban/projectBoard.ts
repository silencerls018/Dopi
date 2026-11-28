import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";

import { hermesRoot } from "../ai/hermes/hermesHome";
import { resolveManagedHermesLaunch } from "../ai/hermes/runtimeManager";
import { stopBoardWorkersSync } from "./stopWorker";

const PROJECT_BOARD_PREFIX = "oxlyc-";

export type ProjectBoardContext = {
  boardId: string;
  projectId: string;
  projectName: string;
  databasePath: string;
  boardRoot: string;
  workerLogsRoot: string;
};

function cleanProjectId(projectId: string): string {
  return String(projectId || "").trim();
}

/** Stable ASCII board slug. Display names may remain Chinese in board.json. */
export function projectBoardId(projectId: string): string {
  const id = cleanProjectId(projectId);
  if (!id || id === "local") return "default";
  return `oxlyc-${crypto.createHash("sha256").update(id).digest("hex").slice(0, 20)}`;
}

export function projectBoardContext(
  projectId: string,
  options: { homeDir?: string; projectName?: string } = {},
): ProjectBoardContext {
  const id = cleanProjectId(projectId);
  const boardId = projectBoardId(id);
  const root = hermesRoot(options.homeDir);
  const boardRoot = boardId === "default" ? root : path.join(root, "kanban", "boards", boardId);
  return {
    boardId,
    projectId: id,
    projectName: String(options.projectName || id || "本地会话").trim(),
    databasePath: boardId === "default" ? path.join(root, "kanban.db") : path.join(boardRoot, "kanban.db"),
    boardRoot,
    workerLogsRoot: boardId === "default" ? path.join(root, "kanban", "logs") : path.join(boardRoot, "logs"),
  };
}

function readJsonObject(filePath: string): Record<string, unknown> | null {
  try {
    const parsed = JSON.parse(fs.readFileSync(filePath, "utf8"));
    return parsed && typeof parsed === "object" && !Array.isArray(parsed)
      ? parsed as Record<string, unknown>
      : null;
  } catch {
    return null;
  }
}

/** Enumerate only oxlyc-owned project boards; arbitrary Hermes boards stay out of the film-project UI. */
export function listProjectBoards(options: { homeDir?: string } = {}): ProjectBoardContext[] {
  const root = hermesRoot(options.homeDir);
  const boardsRoot = path.join(root, "kanban", "boards");
  let entries: fs.Dirent[];
  try {
    entries = fs.readdirSync(boardsRoot, { withFileTypes: true });
  } catch {
    return [];
  }
  const result: ProjectBoardContext[] = [];
  for (const entry of entries) {
    if (!entry.isDirectory() || !entry.name.startsWith(PROJECT_BOARD_PREFIX)) continue;
    const boardRoot = path.join(boardsRoot, entry.name);
    const metadata = readJsonObject(path.join(boardRoot, "board.json"));
    const projectId = typeof metadata?.project_id === "string" ? metadata.project_id.trim() : "";
    if (!projectId) continue;
    result.push({
      boardId: entry.name,
      projectId,
      projectName: typeof metadata?.name === "string" && metadata.name.trim() ? metadata.name.trim() : projectId,
      boardRoot,
      databasePath: path.join(boardRoot, "kanban.db"),
      workerLogsRoot: path.join(boardRoot, "logs"),
    });
  }
  return result.sort((a, b) => a.projectName.localeCompare(b.projectName, "zh-CN"));
}

export function projectBoardMtimeMs(options: { homeDir?: string } = {}): number {
  let latest = -1;
  for (const board of listProjectBoards(options)) {
    for (const filePath of [board.databasePath, `${board.databasePath}-wal`, path.join(board.boardRoot, "board.json")]) {
      try {
        latest = Math.max(latest, fs.statSync(filePath).mtimeMs);
      } catch {
        /* board may be between metadata creation and DB initialization */
      }
    }
    try {
      for (const entry of fs.readdirSync(board.workerLogsRoot, { withFileTypes: true })) {
        if (!entry.isFile() || !(entry.name.endsWith(".log") || entry.name.endsWith(".usage.jsonl"))) continue;
        latest = Math.max(latest, fs.statSync(path.join(board.workerLogsRoot, entry.name)).mtimeMs);
      }
    } catch {
      /* no workers have logged on this board yet */
    }
  }
  return latest;
}

/** Project-owned Board data only. Prompt delivery must not rescan for token-log writes. */
export function projectBoardDataMtimeMs(options: { homeDir?: string } = {}): number {
  let latest = -1;
  for (const board of listProjectBoards(options)) {
    for (const filePath of [board.databasePath, `${board.databasePath}-wal`, path.join(board.boardRoot, "board.json")]) {
      try {
        latest = Math.max(latest, fs.statSync(filePath).mtimeMs);
      } catch {
        /* board may be between metadata creation and DB initialization */
      }
    }
  }
  return latest;
}

/** App-exit safety: synchronously stop every tracked project worker so no hidden process keeps spending tokens. */
export function stopAllProjectWorkersOnExit(options: { homeDir?: string; env?: NodeJS.ProcessEnv } = {}): number {
  const launch = resolveManagedHermesLaunch({ homeDir: options.homeDir, env: options.env });
  if (!launch) return 0;
  const root = hermesRoot(options.homeDir);
  const boards = listProjectBoards({ homeDir: options.homeDir });
  const defaultDb = path.join(root, "kanban.db");
  if (fs.existsSync(defaultDb)) {
    boards.push({
      boardId: "default",
      projectId: "",
      projectName: "旧版共享看板",
      databasePath: defaultDb,
      boardRoot: root,
      workerLogsRoot: path.join(root, "kanban", "logs"),
    });
  }
  let stopped = 0;
  for (const board of boards) {
    const env: NodeJS.ProcessEnv = {
      ...(options.env ?? process.env),
      HERMES_KANBAN_DB: board.databasePath,
      NO_COLOR: "1",
      PYTHONUNBUFFERED: "1",
    };
    if (launch.pythonPathEntry) {
      env.PYTHONPATH = [launch.pythonPathEntry, env.PYTHONPATH].filter(Boolean).join(path.delimiter);
    }
    const result = stopBoardWorkersSync(board.databasePath, "Dopi 应用退出，停止后台任务", launch, env);
    stopped += result.stopped;
    if (!result.ok) console.warn(`[oxlyc:desktop] worker stop failed on ${board.boardId}: ${result.error}`);
  }
  return stopped;
}

/** Stop only one project's board workers before that project is removed. */
export function stopProjectBoardWorkers(projectId: string, options: { homeDir?: string; env?: NodeJS.ProcessEnv } = {}): number {
  const context = projectBoardContext(projectId, { homeDir: options.homeDir });
  if (context.boardId === "default" || !fs.existsSync(context.databasePath)) return 0;
  const launch = resolveManagedHermesLaunch({ homeDir: options.homeDir, env: options.env });
  if (!launch) throw new Error("无法启动 Hermes 来停止该项目的后台任务，项目未删除");
  const env: NodeJS.ProcessEnv = {
    ...(options.env ?? process.env),
    HERMES_KANBAN_DB: context.databasePath,
    NO_COLOR: "1",
    PYTHONUNBUFFERED: "1",
  };
  if (launch.pythonPathEntry) env.PYTHONPATH = [launch.pythonPathEntry, env.PYTHONPATH].filter(Boolean).join(path.delimiter);
  const result = stopBoardWorkersSync(context.databasePath, "正在删除项目，停止后台任务", launch, env);
  if (!result.ok) throw new Error(`后台任务未能全部停止，项目未删除：${result.error}`);
  return result.stopped;
}

/** Remove only an Oxlyc-owned per-project board. The legacy shared default board is never touched. */
export function removeProjectBoard(projectId: string, options: { homeDir?: string } = {}): boolean {
  const context = projectBoardContext(projectId, { homeDir: options.homeDir });
  if (context.boardId === "default" || !context.boardId.startsWith(PROJECT_BOARD_PREFIX)) return false;
  const boardsRoot = path.resolve(hermesRoot(options.homeDir), "kanban", "boards");
  const resolved = path.resolve(context.boardRoot);
  if (!resolved.startsWith(`${boardsRoot}${path.sep}`) || !fs.existsSync(resolved)) return false;
  fs.rmSync(resolved, { recursive: true, force: true });
  return true;
}
