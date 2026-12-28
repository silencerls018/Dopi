// 项目存储 —— 从 runtime.ts 拆出（见
// docs/plan/2026-06-04-runtime-split-execution.md 第 6 步）。
// 依赖底层 runtimePaths / jsonFile / workspace，不反向依赖 runtime（无循环）。
// 删除了原 runtime 里的死代码 uniqueDir / toSummary（全仓零调用，规则 1）。
import { invalidFilenameCharacters } from '../shared/textCharacters';
import { fileStem, resolveMediaPath } from '../assets/managedMedia';
import crypto from "node:crypto";
import { resolveAliasedAssetPath } from '../assets/assetPathAliases';
import fs from "node:fs";
import path from "node:path";
import { writeJsonFileAtomic } from "../jsonFile";
import type { JsonRecord } from "../jsonUtils";
import { ensureDir, getProjectsRoot, getWorkspaceRepositoryDeps } from "../runtimePaths";
import { isStableAbsolutePath } from "../settings/projectLocationSettings";
import { discoverWorkspacesOnce, findMovedWorkspace, markWorkspaceRemoved } from "../workspace/workspaceDiscovery";
import {
  backfillWorkspaceOrigins,
  findRecentWorkspace,
  rememberWorkspace,
  removeWorkspaceReference,
} from "../workspace/workspaceRegistry";
import {
  createWorkspaceProject,
  diagnoseWorkspaceProject,
  gcEmptyDraftWorkspaceProjects,
  listWorkspaceProjects,
  listWorkspaceProjectsAsync,
  type WorkspaceProjectSummary,
  readWorkspaceProject,
  recoverWorkspaceProject,
  resolveWorkspaceProjectDir,
  saveWorkspaceProject,
} from "../workspace/workspaceRepository";

export type ProjectRecord = {
  id: string;
  name: string;
  createdAt: number;
  updatedAt: number;
  revision?: number;
  savedAt?: number;
  thumbnail?: string;
  thumbnailUrls?: string[];
  seedKey?: string;
  /** 草稿态标记：新建空白零编辑项目，启动 GC 会回收。首次 save 即清除。见 workspaceRepository.gcEmptyDraftWorkspaceProjects。 */
  draft?: boolean;
  version: number;
  payload?: unknown;
  rootPath?: string;
  missing?: boolean;
};

export function sanitizeName(value: unknown, fallback = "Untitled"): string {
  const text = String(value || "").trim() || fallback;
  return text
    .replace(invalidFilenameCharacters, "_")
    .replace(/\s+/g, " ")
    .slice(0, 90)
    .trim() || fallback;
}

export function projectDirById(projectId: string): string | null {
  const deps = getWorkspaceRepositoryDeps();
  return resolveWorkspaceProjectDir(projectId, deps) || findMovedWorkspace(deps.defaultProjectsRoot, projectId);
}

function getInputRootPath(input: unknown): string | null {
  if (!input || typeof input !== "object" || Array.isArray(input)) return null;
  const rootPath = (input as JsonRecord).rootPath;
  return typeof rootPath === "string" && rootPath.trim() ? rootPath.trim() : null;
}

// 启动 GC「一进程一次」guard：首次列举 = App 启动加载库，
// 此刻盘上任何 draft 必来自上一个进程（本进程还没新建过）→ 回收它们是安全的；本会话之后新建的
// 草稿在 GC 之后才产生，guard 保证只跑一次 → 永不误删当前会话项目。挂在 listProjects 而非 main.ts，
// 既守住「启动一次」语义，又不越界改 main.ts（范围外）。
let emptyDraftGcDone = false;

export function resetEmptyDraftGcGuard(): void {
  emptyDraftGcDone = false;
}

export function listProjects(): Array<Omit<ProjectRecord, "payload">> {
  const deps = prepareProjectList();
  return finishProjectList(deps, listWorkspaceProjects(deps));
}

/** A separate MCP process may be listing a draft still in use by the desktop
 * or another client. Only the library owner runs startup GC and removes entries. */
export function listProjectsForTools() {
  return listWorkspaceProjects(prepareProjectList(false)).sort((a, b) => b.updatedAt - a.updatedAt);
}

export async function listProjectsAsync(): Promise<Array<Omit<ProjectRecord, "payload">>> {
  const deps = prepareProjectList();
  return finishProjectList(deps, await listWorkspaceProjectsAsync(deps));
}

function prepareProjectList(recycleDrafts = true) {
  const deps = getWorkspaceRepositoryDeps();
  // 存量 registry 没有来源字段：按当前（切换前）默认根冻结一次，此后不随设置变化重算。
  const entries = backfillWorkspaceOrigins(deps.settingsRoot, deps.defaultProjectsRoot);
  const discovered = discoverWorkspacesOnce(deps.defaultProjectsRoot);
  // Discovery is not an open action. Rewriting unchanged records also resets lastOpenedAt.
  const known = discovered.length ? new Map(entries.map(entry => [entry.id, entry])) : null;
  for (const project of discovered) {
    const entry = known?.get(project.id);
    if (entry && entry.rootPath === project.lastKnownRootPath && entry.name === project.name) continue;
    rememberWorkspace(deps.settingsRoot, project, {
      source: "native",
      nativeRootPath: deps.defaultProjectsRoot,
    }, { folderConflict: 'skip' });
  }
  // 启动首次列举顺手回收上个进程遗留的空白草稿（默认根存在才跑，避免根被移走时雪崩）。
  if (recycleDrafts && !emptyDraftGcDone) {
    emptyDraftGcDone = true;
    if (fs.existsSync(deps.defaultProjectsRoot)) {
      gcEmptyDraftWorkspaceProjects(deps);
    }
  }
  return deps;
}

function finishProjectList(deps: ReturnType<typeof getWorkspaceRepositoryDeps>, projects: WorkspaceProjectSummary[]) {
  // 自愈对齐磁盘 ↔ registry:native 项目(oxlyc 自管目录,~/Documents/oxlyc Projects 内)
  // 若文件夹已不存在 = 真删(本地盘不会临时消失),从 registry 摘除引用,不再当幽灵卡片展示。
  // 防雪崩:仅当默认根本身仍存在时才清;根整体不可访问(被移走/同步中)则全部保留,等其回归。
  // external「打开文件夹」绑定的 missing 一律保留——外部盘/目录可能临时卸载,回来即恢复。
  const alive = projects.filter((project) => {
    const entry = project.missing ? findRecentWorkspace(deps.settingsRoot, project.id) : null;
    const nativeRootExists = Boolean(
      entry?.source === "native" && entry.nativeRootPath && fs.existsSync(entry.nativeRootPath),
    );
    // A missing folder may have reappeared or been relinked while the async list yielded.
    if (project.missing && project.source === "native" && nativeRootExists &&
        entry?.missing && entry.rootPath === project.rootPath) {
      removeWorkspaceReference(deps.settingsRoot, project.id);
      return false;
    }
    return true;
  });
  return alive.sort((a, b) => b.updatedAt - a.updatedAt);
}

// 自动创建（例如工具调用）使用独立目录名，手动创建保留用户输入的文件夹名。
export function createDefaultProject(input: unknown): ProjectRecord {
  const root = getProjectsRoot();
  ensureDir(root);
  const rawName =
    input && typeof input === "object" && !Array.isArray(input) ? (input as JsonRecord).name : undefined;
  const folderBase = sanitizeName(rawName, "project");
  const unique = `${folderBase}-${Date.now().toString(36)}-${crypto.randomUUID().slice(0, 8)}`;
  const rootPath = path.join(root, unique);
  return createWorkspaceProject(
    {
      rootPath,
      record: input,
      origin: { source: "native", nativeRootPath: root },
    },
    getWorkspaceRepositoryDeps(),
  );
}

export function createProject(input: unknown): ProjectRecord {
  const request = input as JsonRecord | null;
  if (typeof request?.parentPath === 'string' && request.parentPath) {
    if (!isStableAbsolutePath(request.parentPath)) throw new Error('请选择项目父目录');
    const deps = getWorkspaceRepositoryDeps();
    const useDefault = request.parentPath === deps.defaultProjectsRoot;
    if (useDefault) ensureDir(deps.defaultProjectsRoot);
    const base = fileStem(String(request.name || ''), '项目');
    for (let suffix = 0; ; suffix++) {
      const name = base + (suffix ? '(' + suffix + ')' : '');
      const rootPath = path.join(request.parentPath, name);
      try { fs.mkdirSync(rootPath); }
      catch (error) { if ((error as NodeJS.ErrnoException).code === 'EEXIST') continue; throw error; }
      writeJsonFileAtomic(path.join(rootPath, '.oxlyc', 'media-layout.json'), { version: 1 });
      return createWorkspaceProject({
        rootPath,
        record: { ...request, name },
        origin: useDefault ? { source: 'native', nativeRootPath: deps.defaultProjectsRoot } : { source: 'folder' },
      }, deps);
    }
  }
  const rootPath = getInputRootPath(input);
  if (rootPath) {
    return createWorkspaceProject(
      { rootPath, record: input, origin: { source: "folder" } },
      getWorkspaceRepositoryDeps(),
    );
  }

  // 无 rootPath ＝「新建项目」：落到默认根的自动文件夹，而不是报错。
  return createDefaultProject(input);
}

export function readProject(projectId: string): ProjectRecord | null {
  const id = String(projectId || "").trim();
  return readWorkspaceProject(id, getWorkspaceRepositoryDeps());
}

export function diagnoseProject(projectId: string) {
  return diagnoseWorkspaceProject(String(projectId || "").trim(), getWorkspaceRepositoryDeps());
}

export function recoverProject(projectId: string): ProjectRecord {
  return recoverWorkspaceProject(String(projectId || "").trim(), getWorkspaceRepositoryDeps());
}

export function saveProject(projectId: string, input: unknown): ProjectRecord {
  const id = String(projectId || "").trim();
  return saveWorkspaceProject(id, input, getWorkspaceRepositoryDeps());
}

export function deleteProject(projectId: string): { id: string; deleted: boolean; preservedPath?: string } {
  const id = String(projectId || "").trim();
  if (!id) throw new Error("projectId is required");
  const deps = getWorkspaceRepositoryDeps();
  // Library removal keeps every file in place, including uploads, exports,
  // BOT outputs and unknown formats. Both IPC deletion paths use this boundary.
  const projectDir = findRecentWorkspace(deps.settingsRoot, id)?.rootPath || findMovedWorkspace(deps.defaultProjectsRoot, id);
  const preservedPath = projectDir && fs.existsSync(projectDir) && fs.statSync(projectDir).isDirectory()
    ? path.resolve(projectDir) : undefined;
  // Mark first: failure leaves the entry intact. Otherwise startup discovery
  // would resurrect a retained project after it was removed.
  if (preservedPath) markWorkspaceRemoved(preservedPath);
  removeWorkspaceReference(deps.settingsRoot, id);
  return { id, deleted: false, ...(preservedPath ? { preservedPath } : {}) };
}

export function resolveProjectRelativePath(projectId: string, relativePath: string): string {
  const projectDir = projectDirById(String(projectId || "").trim());
  if (!projectDir) throw new Error("Project not found");
  const value = String(relativePath || "");
  if (!value.trim()) return path.resolve(projectDir);
  const resolved = resolveMediaPath(projectDir, value);
  return fs.existsSync(resolved) ? resolved : resolveAliasedAssetPath(projectDir, value);
}
