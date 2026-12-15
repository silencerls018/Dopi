import fs from "node:fs";
import path from "node:path";
import { readJsonFile, writeJsonFileAtomic } from "../jsonFile";
import { migrateLegacyProjectFolder } from "./legacyProjectMigration";
import { initializeWorkspace, readWorkspaceManifest, readWorkspaceManifestSummary, writeWorkspaceManifest } from "./workspaceManifest";
import {
  backfillWorkspaceOrigins,
  findRecentWorkspace,
  listRecentWorkspaces,
  rememberWorkspace,
  removeWorkspaceReference,
} from "./workspaceRegistry";
import {
  normalizeWorkspaceProjectRecord,
  workspaceProjectRecordSchema,
  type RecentWorkspaceEntry,
  type WorkspaceOrigin,
  type WorkspaceProjectSource,
  type WorkspaceProjectRecordV2,
} from "./workspaceTypes";
import {
  workspaceProjectBackupFile,
  workspaceProjectFile,
  workspaceProjectQuarantineFile,
} from "./workspacePaths";
import { ensureFilmProjectAgentsFile, filmProjectAgentsContent } from "./projectAgents";

export type WorkspaceRepositoryDeps = {
  settingsRoot: string;
  defaultProjectsRoot: string;
};

export type WorkspaceProjectDiagnosticStatus =
  | "ok"
  | "not-registered"
  | "missing-folder"
  | "missing-manifest"
  | "corrupt-manifest"
  | "id-mismatch";

export type WorkspaceProjectDiagnostic = {
  projectId: string;
  rootPath?: string;
  status: WorkspaceProjectDiagnosticStatus;
  recoverable: boolean;
  backupAvailable: boolean;
};

function readValidProjectRecord(filePath: string, projectId: string): WorkspaceProjectRecordV2 | null {
  if (!fs.existsSync(filePath)) return null;
  try {
    const parsed = workspaceProjectRecordSchema.safeParse(readJsonFile(filePath));
    if (!parsed.success || parsed.data.id !== projectId) return null;
    return normalizeWorkspaceProjectRecord(parsed.data);
  } catch {
    return null;
  }
}

function backupWorkspaceProject(rootPath: string, record: WorkspaceProjectRecordV2): void {
  writeJsonFileAtomic(workspaceProjectBackupFile(rootPath), record);
}

export function diagnoseWorkspaceProject(
  projectId: string,
  deps: WorkspaceRepositoryDeps,
): WorkspaceProjectDiagnostic {
  const id = String(projectId || "").trim();
  const entry = findRecentEntry(id, deps);
  if (!entry) return { projectId: id, status: "not-registered", recoverable: false, backupAvailable: false };
  const rootPath = entry.rootPath;
  if (entry.missing || !fs.existsSync(rootPath)) {
    return { projectId: id, rootPath, status: "missing-folder", recoverable: false, backupAvailable: false };
  }
  const backupAvailable = Boolean(readValidProjectRecord(workspaceProjectBackupFile(rootPath), id));
  const manifestPath = workspaceProjectFile(rootPath);
  if (!fs.existsSync(manifestPath)) {
    return { projectId: id, rootPath, status: "missing-manifest", recoverable: backupAvailable, backupAvailable };
  }
  try {
    const parsed = workspaceProjectRecordSchema.safeParse(readJsonFile(manifestPath));
    if (!parsed.success) {
      return { projectId: id, rootPath, status: "corrupt-manifest", recoverable: backupAvailable, backupAvailable };
    }
    if (parsed.data.id !== id) {
      return { projectId: id, rootPath, status: "id-mismatch", recoverable: backupAvailable, backupAvailable };
    }
    return { projectId: id, rootPath, status: "ok", recoverable: false, backupAvailable };
  } catch {
    return { projectId: id, rootPath, status: "corrupt-manifest", recoverable: backupAvailable, backupAvailable };
  }
}

export function recoverWorkspaceProject(
  projectId: string,
  deps: WorkspaceRepositoryDeps,
): WorkspaceProjectRecordV2 {
  const diagnostic = diagnoseWorkspaceProject(projectId, deps);
  if (!diagnostic.rootPath || !diagnostic.recoverable) {
    throw new Error(`Workspace project is not recoverable: ${projectId}`);
  }
  const backup = readValidProjectRecord(workspaceProjectBackupFile(diagnostic.rootPath), projectId);
  if (!backup) throw new Error(`Workspace project backup is unavailable: ${projectId}`);
  const manifestPath = workspaceProjectFile(diagnostic.rootPath);
  if (fs.existsSync(manifestPath)) {
    fs.copyFileSync(manifestPath, workspaceProjectQuarantineFile(diagnostic.rootPath, Date.now()));
  }
  const recovered = writeWorkspaceManifest(diagnostic.rootPath, {
    ...backup,
    name: findRecentWorkspace(deps.settingsRoot, projectId)?.name ?? backup.name,
    lastKnownRootPath: diagnostic.rootPath,
  });
  rememberWorkspace(deps.settingsRoot, recovered);
  return recovered;
}

export type { WorkspaceProjectSource } from "./workspaceTypes";

export type WorkspaceProjectSummary = Omit<WorkspaceProjectRecordV2, "payload"> & {
  rootPath: string;
  missing: boolean;
  source: WorkspaceProjectSource;
  // 列表用的封面：从 manifest 的 generationCanvas 节点结果派生（不持久化进 manifest）。
  // 修「最近项目白屏」根因——桌面 list 旧逻辑只读 manifest 现有字段、不从画布节点派生。
  // thumbnail/thumbnailUrls 只装可 <img> 渲染的 URL；coverVideoUrl 是无图封面时的视频兜底
  //（卡片用 <video> 首帧当封面）。派生结果保存在可重建的轻量摘要中。
  thumbnail?: string;
  thumbnailUrls?: string[];
  coverVideoUrl?: string;
};

function persistedProjectSource(entry: RecentWorkspaceEntry): WorkspaceProjectSource {
  return entry.source === "native" && entry.nativeRootPath ? "native" : "folder";
}

export { deriveProjectCoverFromRaw as deriveProjectCover } from './projectCoverDerive';
export type { ProjectCover } from './projectCoverDerive';

type RecordInput = {
  preserveProjectName?: boolean;
  id?: unknown;
  name?: unknown;
  seedKey?: unknown;
  draft?: unknown;
  payload?: unknown;
};

function asRecordInput(input: unknown): RecordInput {
  return input && typeof input === "object" ? (input as RecordInput) : { payload: input };
}

function inputName(input: unknown, fallback?: string): string | undefined {
  const value = asRecordInput(input).name;
  return typeof value === "string" && value.trim() ? value.trim() : fallback;
}

function inputPayload(input: unknown): unknown {
  const objectInput = asRecordInput(input);
  return Object.prototype.hasOwnProperty.call(objectInput, "payload") ? objectInput.payload : input;
}

function withoutPayload(
  record: WorkspaceProjectRecordV2,
  rootPath: string,
  missing: boolean,
  source: WorkspaceProjectSource,
): WorkspaceProjectSummary {
  const { payload: _payload, ...summary } = record;
  return {
    ...summary,
    rootPath,
    missing,
    source,
  };
}

function hasLegacyProjectFile(rootPath: string): boolean {
  try {
    const filePath = path.join(path.resolve(rootPath), "project.json");
    return fs.existsSync(filePath) && fs.statSync(filePath).isFile();
  } catch {
    return false;
  }
}

function findRecentEntry(projectId: string, deps: WorkspaceRepositoryDeps) {
  return listRecentWorkspaces(deps.settingsRoot).find((entry) => entry.id === projectId) ?? null;
}

function readManifestOrMigrateLegacy(rootPath: string): WorkspaceProjectRecordV2 | null {
  const manifest = readWorkspaceManifest(rootPath);
  if (manifest) return manifest;
  if (!hasLegacyProjectFile(rootPath)) return null;
  return migrateLegacyProjectFolder(rootPath);
}

export function createWorkspaceProject(
  input: { rootPath: string; record: unknown; origin?: WorkspaceOrigin },
  deps: WorkspaceRepositoryDeps,
): WorkspaceProjectRecordV2 {
  const rootPath = path.resolve(input.rootPath);
  const raw = asRecordInput(input.record);
  const initialized = initializeWorkspace(rootPath, {
    name: inputName(raw),
    payload: inputPayload(input.record),
  });
  const record = normalizeWorkspaceProjectRecord({
    ...initialized,
    ...(typeof raw.id === "string" && raw.id.trim() ? { id: raw.id.trim() } : {}),
    ...(typeof raw.seedKey === "string" && raw.seedKey.trim() ? { seedKey: raw.seedKey.trim() } : {}),
    ...(raw.draft === true ? { draft: true } : {}),
    lastKnownRootPath: rootPath,
  });
  writeWorkspaceManifest(rootPath, record);
  backupWorkspaceProject(rootPath, record);
  ensureFilmProjectAgentsFile(rootPath);
  const defaultRoot = path.resolve(deps.defaultProjectsRoot);
  const fallbackOrigin: WorkspaceOrigin =
    rootPath !== defaultRoot && rootPath.startsWith(`${defaultRoot}${path.sep}`)
      ? { source: "native", nativeRootPath: defaultRoot }
      : { source: "folder" };
  rememberWorkspace(deps.settingsRoot, record, input.origin ?? fallbackOrigin);
  return record;
}

export function listWorkspaceProjects(deps: WorkspaceRepositoryDeps): WorkspaceProjectSummary[] {
  backfillWorkspaceOrigins(deps.settingsRoot, deps.defaultProjectsRoot);
  return listRecentWorkspaces(deps.settingsRoot).map((entry) => {
    const source = persistedProjectSource(entry);
    if (entry.missing) {
      return withoutPayload(
        normalizeWorkspaceProjectRecord({
          id: entry.id,
          name: entry.name,
          version: 2,
          createdAt: entry.lastOpenedAt,
          updatedAt: entry.lastOpenedAt,
          savedAt: entry.lastOpenedAt,
          revision: 0,
          lastKnownRootPath: entry.rootPath,
        }),
        entry.rootPath,
        true,
        source,
      );
    }
    const manifest = readWorkspaceManifestSummary(entry.rootPath);
    if (!manifest || manifest.id !== entry.id) {
      if (hasLegacyProjectFile(entry.rootPath)) {
        return withoutPayload(
          normalizeWorkspaceProjectRecord({
            id: entry.id,
            name: entry.name,
            version: 2,
            createdAt: entry.lastOpenedAt,
            updatedAt: entry.lastOpenedAt,
            savedAt: entry.lastOpenedAt,
            revision: 0,
            lastKnownRootPath: entry.rootPath,
          }),
          entry.rootPath,
          false,
          source,
        );
      }
      return withoutPayload(
        normalizeWorkspaceProjectRecord({
          id: entry.id,
          name: entry.name,
          version: 2,
          createdAt: entry.lastOpenedAt,
          updatedAt: entry.lastOpenedAt,
          savedAt: entry.lastOpenedAt,
          revision: 0,
          lastKnownRootPath: entry.rootPath,
        }),
        entry.rootPath,
        false,
        source,
      );
    }
    ensureFilmProjectAgentsFile(entry.rootPath);
    return withoutPayload({ ...manifest, lastKnownRootPath: entry.rootPath }, entry.rootPath, false, source);
  });
}

export function readWorkspaceProject(projectId: string, deps: WorkspaceRepositoryDeps): WorkspaceProjectRecordV2 | null {
  const entry = findRecentEntry(projectId, deps);
  if (!entry || entry.missing) {
    return null;
  }
  const manifest = readManifestOrMigrateLegacy(entry.rootPath);
  if (!manifest || manifest.id !== projectId) {
    return null;
  }
  ensureFilmProjectAgentsFile(entry.rootPath);
  return normalizeWorkspaceProjectRecord({ ...manifest, lastKnownRootPath: entry.rootPath });
}

export function saveWorkspaceProject(
  projectId: string,
  record: unknown,
  deps: WorkspaceRepositoryDeps,
): WorkspaceProjectRecordV2 {
  const entry = findRecentEntry(projectId, deps);
  if (!entry || entry.missing) {
    throw new Error(`Workspace project not found: ${projectId}`);
  }
  const existing = readWorkspaceProject(projectId, deps);
  if (!existing) {
    throw new Error(`Workspace project not found: ${projectId}`);
  }
  const now = Date.now();
  const next = normalizeWorkspaceProjectRecord({
    ...existing,
    // 首次真实保存 = 从草稿态 promote 为持久态：清掉 draft 标记，此后 GC 永不回收它。
    draft: undefined,
    name: asRecordInput(record).preserveProjectName ? existing.name : inputName(record, existing.name),
    updatedAt: now,
    savedAt: now,
    revision: existing.revision + 1,
    payload: inputPayload(record),
    lastKnownRootPath: entry.rootPath,
  });
  backupWorkspaceProject(entry.rootPath, existing);
  const written = writeWorkspaceManifest(entry.rootPath, next);
  rememberWorkspace(deps.settingsRoot, written);
  return written;
}

export function removeWorkspaceProjectReference(
  projectId: string,
  deps: WorkspaceRepositoryDeps,
): { id: string; deleted: boolean } {
  removeWorkspaceReference(deps.settingsRoot, projectId);
  return { id: projectId, deleted: false };
}

/**
 * 回收已确认空白的 workspace 草稿（真删盘）。用户移除项目不走此入口。
 * - native（默认根内的 oxlyc 原生项目）→ fs.rmSync 整个目录，deleted:true。
 * - folder（用户用「打开文件夹」绑定的外部目录）→ **绝不碰用户的文件**，只解绑库引用，deleted:false。
 * 双重边界防误删用户目录：必须解析出真实目录、source 判 native、且严格位于默认根之下（非根本身）。
 */
export function deleteWorkspaceProject(
  projectId: string,
  deps: WorkspaceRepositoryDeps,
): { id: string; deleted: boolean } {
  backfillWorkspaceOrigins(deps.settingsRoot, deps.defaultProjectsRoot);
  const entry = findRecentWorkspace(deps.settingsRoot, projectId);
  const dir = resolveWorkspaceProjectDir(projectId, deps); // 解析必须在解绑引用之前
  removeWorkspaceReference(deps.settingsRoot, projectId);
  if (!dir || entry?.source !== "native" || !entry.nativeRootPath) {
    return { id: projectId, deleted: false };
  }
  const resolved = path.resolve(dir);
  const nativeRoot = path.resolve(entry.nativeRootPath);
  const isNative = resolved !== nativeRoot && resolved.startsWith(`${nativeRoot}${path.sep}`);
  if (!isNative) return { id: projectId, deleted: false }; // 外部文件夹：只解绑，不删用户内容
  fs.rmSync(resolved, { recursive: true, force: true });
  return { id: projectId, deleted: true };
}

// Only initial project metadata and the unmodified generated charter are
// disposable. Scan the whole tree: imports, scene outputs, music, exports and
// BOT files need not live under assets/. Unknown files and unreadable paths stay.
function draftHasUserFiles(root: string): boolean {
  const metadata = new Set([
    workspaceProjectFile(root),
    workspaceProjectBackupFile(root),
    path.join(root, ".oxlyc", "project-summary.json"),
  ]);
  function visit(dir: string): boolean {
    for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
      const full = path.join(dir, entry.name);
      if (entry.isSymbolicLink()) return true;
      if (entry.isDirectory()) {
        if (visit(full)) return true;
      } else if (entry.isFile()) {
        if (entry.name === ".DS_Store" || metadata.has(full)) continue;
        if (full === path.join(root, "AGENTS.md") && fs.readFileSync(full, "utf8") === filmProjectAgentsContent(root)) continue;
        return true;
      } else {
        return true;
      }
    }
    return false;
  }
  try { return visit(root); } catch { return true; }
}

/**
 * 启动 GC：回收「从未编辑的空白草稿」，防项目库再次堆满「未命名」垃圾（审计 P0-3）。
 * 仅当全部判据满足才删（AND，宁可漏删不可误删）：
 *   native（默认根内）+ 目录在（!missing）+ draft===true + revision===0 + 整个目录只有初始元数据。
 * folder/external 一律豁免（复用 deleteWorkspaceProject 的双重边界，绝不碰用户文件）。
 * 不变量 `revision===0 ⟺ 落盘 payload 即出生默认值` 保证「revision 0 的草稿 = 可证明的零编辑」。
 * 调用方负责「一进程一次」（见 repository.listProjects 的 once-guard），故本会话新建的草稿不会被误删。
 */
export function gcEmptyDraftWorkspaceProjects(
  deps: WorkspaceRepositoryDeps,
): { recycled: string[]; scanned: number } {
  const projects = listWorkspaceProjects(deps);
  const recycled: string[] = [];
  for (const project of projects) {
    if (project.source !== "native") continue;
    if (project.missing) continue;
    if (project.draft !== true) continue;
    if ((project.revision ?? 0) !== 0) continue;
    const dir = resolveWorkspaceProjectDir(project.id, deps);
    if (!dir) continue;
    if (draftHasUserFiles(dir)) continue;
    const result = deleteWorkspaceProject(project.id, deps);
    if (result.deleted) recycled.push(project.id);
  }
  if (recycled.length) {
    console.info(`[gc] recycled ${recycled.length} empty draft project(s): ${recycled.join(", ")}`);
  }
  return { recycled, scanned: projects.length };
}

export function resolveWorkspaceProjectDir(projectId: string, deps: WorkspaceRepositoryDeps): string | null {
  const entry = findRecentEntry(projectId, deps);
  if (!entry || entry.missing || !fs.existsSync(entry.rootPath)) {
    return null;
  }
  // Asset/cache lookups need identity, not the full canvas payload. The summary
  // validates the manifest signature and rebuilds itself after external changes.
  const manifest = readWorkspaceManifestSummary(entry.rootPath) ??
    (hasLegacyProjectFile(entry.rootPath) ? readManifestOrMigrateLegacy(entry.rootPath) : null);
  if (!manifest || manifest.id !== projectId) {
    return null;
  }
  return entry.rootPath;
}
