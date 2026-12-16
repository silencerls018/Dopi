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
import { ensureExportDirs } from "../export/exportPaths";
import { writeJsonFileAtomic } from "../jsonFile";
import type { JsonRecord } from "../jsonUtils";
import { PROJECT_FILE, ensureDir, getProjectsRoot, getWorkspaceRepositoryDeps, readJson } from "../runtimePaths";
import { isStableAbsolutePath } from "../settings/projectLocationSettings";
import {
  discoverLegacyProjectsOnce,
  isLegacyProjectSuppressed,
  resetLegacyDiscoveryGuard,
  suppressLegacyProjectRediscovery,
} from "../workspace/legacyProjectMigration";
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

export function normalizeProjectRecord(input: unknown): ProjectRecord {
  if (!input || typeof input !== "object" || Array.isArray(input)) {
    throw new Error("Project record must be an object");
  }
  const raw = input as JsonRecord;
  const id = typeof raw.id === "string" && raw.id.trim() ? raw.id.trim() : `project-${Date.now()}-${crypto.randomUUID().slice(0, 8)}`;
  const time = Date.now();
  return {
    ...(raw as ProjectRecord),
    id,
    name: sanitizeName(raw.name, "Untitled Project"),
    createdAt: typeof raw.createdAt === "number" ? raw.createdAt : time,
    updatedAt: typeof raw.updatedAt === "number" ? raw.updatedAt : time,
    revision: typeof raw.revision === "number" ? raw.revision : 0,
    savedAt: typeof raw.savedAt === "number" ? raw.savedAt : time,
    version: typeof raw.version === "number" ? raw.version : 1,
  };
}

export function legacyProjectDirById(projectId: string): string | null {
  const root = getProjectsRoot();
  ensureDir(root);
  for (const entry of fs.readdirSync(root, { withFileTypes: true })) {
    if (!entry.isDirectory()) continue;
    const projectDir = path.join(root, entry.name);
    if (isLegacyProjectSuppressed(projectDir)) continue;
    // 按内容（manifest id）找回项目目录。除了根 project.json（真·legacy），也查
    // .oxlyc/project.json（workspace 项目的清单位置）——这样「文件夹被改名/移动后
    // registry 路径失效」时，仍能扫到它，修「改名后 oxlyc-local 图全部 404 消失」。
    for (const projectFile of [
      path.join(projectDir, PROJECT_FILE),
      path.join(projectDir, ".oxlyc", PROJECT_FILE),
    ]) {
      if (!fs.existsSync(projectFile)) continue;
      const record = readJson<ProjectRecord | null>(projectFile, null);
      if (record?.id === projectId) return projectDir;
    }
  }
  return null;
}

export function projectDirById(projectId: string): string | null {
  return resolveWorkspaceProjectDir(projectId, getWorkspaceRepositoryDeps()) || legacyProjectDirById(projectId);
}

export function ensureProjectFolders(projectDir: string): void {
  ensureDir(projectDir);
  ensureDir(path.join(projectDir, "assets"));
  ensureExportDirs(projectDir);
}

function getInputRootPath(input: unknown): string | null {
  if (!input || typeof input !== "object" || Array.isArray(input)) return null;
  const rootPath = (input as JsonRecord).rootPath;
  return typeof rootPath === "string" && rootPath.trim() ? rootPath.trim() : null;
}

// 启动 GC「一进程一次」guard（仿 discoverLegacyProjectsOnce）：首次列举 = App 启动加载库，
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

export async function listProjectsAsync(): Promise<Array<Omit<ProjectRecord, "payload">>> {
  const deps = prepareProjectList();
  return finishProjectList(deps, await listWorkspaceProjectsAsync(deps));
}

function prepareProjectList() {
  const deps = getWorkspaceRepositoryDeps();
  // 存量 registry 没有来源字段：按当前（切换前）默认根冻结一次，此后不随设置变化重算。
  backfillWorkspaceOrigins(deps.settingsRoot, deps.defaultProjectsRoot);
  // 「发现」legacy 项目是一次性回填语义，不挂在每次列举上（P1 性能根因）：仅进程内
  // 首次列举（或显式 syncLegacyProjects）才扫默认根并把带顶层清单的 legacy 项目重注册
  // 进 registry；之后列举只走 registry（O(已注册数)），不再 O(磁盘目录数) fs 读 + 全量
  // 重写 registry，也不会把已删/已 suppress 的项目反复复活。
  for (const legacyProject of discoverLegacyProjectsOnce(deps.defaultProjectsRoot)) {
    rememberWorkspace(deps.settingsRoot, legacyProject, {
      source: "native",
      nativeRootPath: deps.defaultProjectsRoot,
    }, { folderConflict: 'skip' });
  }
  // 启动首次列举顺手回收上个进程遗留的空白草稿（默认根存在才跑，避免根被移走时雪崩）。
  if (!emptyDraftGcDone) {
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

// 显式同步：清掉一次性发现 guard 并立即重新发现 + 重注册（首次启动后、用户手动刷新库、
// 或外部改动磁盘项目集合时调用）。返回最新列表，避免调用方再单独跑一次 listProjects。
export function syncLegacyProjects(): Array<Omit<ProjectRecord, "payload">> {
  resetLegacyDiscoveryGuard();
  return listProjects();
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
  const workspaceRecord = readWorkspaceProject(id, getWorkspaceRepositoryDeps());
  if (workspaceRecord) return workspaceRecord;

  const projectDir = legacyProjectDirById(id);
  if (!projectDir) return null;
  return normalizeProjectRecord(readJson<ProjectRecord>(path.join(projectDir, PROJECT_FILE), {} as ProjectRecord));
}

export function diagnoseProject(projectId: string) {
  return diagnoseWorkspaceProject(String(projectId || "").trim(), getWorkspaceRepositoryDeps());
}

export function recoverProject(projectId: string): ProjectRecord {
  return recoverWorkspaceProject(String(projectId || "").trim(), getWorkspaceRepositoryDeps());
}

export function saveProject(projectId: string, input: unknown): ProjectRecord {
  const id = String(projectId || "").trim();
  if (readWorkspaceProject(id, getWorkspaceRepositoryDeps())) {
    return saveWorkspaceProject(id, input, getWorkspaceRepositoryDeps());
  }

  const projectDir = legacyProjectDirById(id);
  if (!projectDir) throw new Error("Cannot save unknown workspace project");
  const record = normalizeProjectRecord({ ...(input as JsonRecord), id });
  ensureProjectFolders(projectDir);
  writeJsonFileAtomic(path.join(projectDir, PROJECT_FILE), record);
  return record;
}

export function deleteProject(projectId: string): { id: string; deleted: boolean; preservedPath?: string } {
  const id = String(projectId || "").trim();
  if (!id) throw new Error("projectId is required");
  const deps = getWorkspaceRepositoryDeps();
  // Library removal keeps every file in place, including uploads, exports,
  // BOT outputs and unknown formats. Both IPC deletion paths use this boundary.
  const projectDir = findRecentWorkspace(deps.settingsRoot, id)?.rootPath || legacyProjectDirById(id);
  const preservedPath = projectDir && fs.existsSync(projectDir) && fs.statSync(projectDir).isDirectory()
    ? path.resolve(projectDir) : undefined;
  // Mark first: failure leaves the entry intact. Otherwise startup discovery
  // would resurrect a retained native/legacy project after it was removed.
  if (preservedPath) suppressLegacyProjectRediscovery(preservedPath);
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
