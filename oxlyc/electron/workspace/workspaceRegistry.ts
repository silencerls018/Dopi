import { withWorkspaceWriteLock, WorkspaceLockBusy, workspaceLockTimeoutMs } from "./workspaceWriteLock";
import fs from "node:fs";
import { performance } from "node:perf_hooks";
import path from "node:path";
import { setTimeout as delay } from "node:timers/promises";
import { writeJsonFileAtomic } from "../jsonFile";
import {
  normalizeRecentWorkspaceEntry,
  type RecentWorkspaceEntry,
  type WorkspaceOrigin,
  type WorkspaceProjectRecordV2,
} from "./workspaceTypes";

function readRecentWorkspaceEntries(settingsRoot: string): RecentWorkspaceEntry[] {
  const registryPath = recentWorkspacesPath(settingsRoot);
  if (!fs.existsSync(registryPath)) {
    return [];
  }
  const raw = JSON.parse(fs.readFileSync(registryPath, "utf8"));
  if (!Array.isArray(raw)) {
    return [];
  }
  return raw.map((entry) => normalizeRecentWorkspaceEntry(entry));
}

function writeRecentWorkspaces(settingsRoot: string, entries: RecentWorkspaceEntry[]): void {
  writeJsonFileAtomic(recentWorkspacesPath(settingsRoot), entries);
}

// All registry writers, including the desktop and background helpers, use this directory.
function withRegistryLock<T>(settingsRoot: string, fn: () => T, wait = true): T {
  return withWorkspaceWriteLock(recentWorkspacesPath(settingsRoot) + ".lock", fn, wait, "项目列表正在写入，请稍后重试");
}

function sortRecentWorkspaces(entries: RecentWorkspaceEntry[]): RecentWorkspaceEntry[] {
  return [...entries].sort((a, b) => b.lastOpenedAt - a.lastOpenedAt || a.name.localeCompare(b.name));
}

function withMissingState(entry: RecentWorkspaceEntry): RecentWorkspaceEntry {
  return {
    ...entry,
    missing: !fs.existsSync(entry.rootPath),
  };
}

export function recentWorkspacesPath(settingsRoot: string): string {
  return path.join(path.resolve(settingsRoot), "recent-workspaces.json");
}

export function listRecentWorkspaces(settingsRoot: string): RecentWorkspaceEntry[] {
  return sortRecentWorkspaces(readRecentWorkspaceEntries(settingsRoot).map((entry) => withMissingState(entry)));
}

export function findRecentWorkspace(
  settingsRoot: string,
  projectId: string,
): RecentWorkspaceEntry | null {
  const id = String(projectId || "").trim();
  if (!id) return null;
  const entry = readRecentWorkspaceEntries(settingsRoot).find((item) => item.id === id);
  return entry ? withMissingState(entry) : null;
}

function storedOrigin(entry: RecentWorkspaceEntry | undefined): WorkspaceOrigin | undefined {
  if (entry?.source === "native" && entry.nativeRootPath) {
    return { source: "native", nativeRootPath: path.resolve(entry.nativeRootPath) };
  }
  return entry?.source === "folder" ? { source: "folder" } : undefined;
}

function strictDescendantOf(rootPath: string, candidatePath: string): boolean {
  const root = path.resolve(rootPath);
  const candidate = path.resolve(candidatePath);
  return candidate !== root && candidate.startsWith(`${root}${path.sep}`);
}

/**
 * 老 registry 没有来源字段。切换默认位置前，必须用“旧默认根”冻结一次来源；之后永不重算。
 */
export function backfillWorkspaceOrigins(
  settingsRoot: string,
  defaultProjectsRoot: string,
): RecentWorkspaceEntry[] {
  const nativeRootPath = path.resolve(defaultProjectsRoot);
  return withRegistryLock(settingsRoot, () => {
    const entries = readRecentWorkspaceEntries(settingsRoot);
    let changed = false;
    const next = entries.map((entry) => {
      if (storedOrigin(entry)) return entry;
      changed = true;
      return normalizeRecentWorkspaceEntry({
        ...entry,
        ...(strictDescendantOf(nativeRootPath, entry.rootPath)
          ? { source: "native", nativeRootPath }
          : { source: "folder" }),
      });
    });
    const sorted = sortRecentWorkspaces(next);
    if (changed) writeRecentWorkspaces(settingsRoot, sorted);
    return sorted.map((entry) => withMissingState(entry));
  });
}

export function rememberWorkspace(
  settingsRoot: string,
  record: WorkspaceProjectRecordV2,
  origin?: WorkspaceOrigin,
  options: { folderConflict?: 'skip' | 'throw' } = {},
): RecentWorkspaceEntry[] {
  if (!record.lastKnownRootPath) {
    throw new Error("Workspace registry entry requires rootPath from the selected workspace");
  }

  // 锁内重读→改→写：与并发的 host/app 串行，杜绝「后写覆盖先写丢条目」。
  return withRegistryLock(settingsRoot, () => {
    const currentEntries = readRecentWorkspaceEntries(settingsRoot);
    const existing = currentEntries.find((entry) => entry.id === record.id);
    // 已冻结的来源优先：保存/恢复/legacy 再发现都不能把外部项目改成 native。
    const rootPath = path.resolve(record.lastKnownRootPath as string);
    const relocated = options.folderConflict && existing && path.relative(existing.rootPath, rootPath) !== "";
    if (relocated && fs.existsSync(existing.rootPath) && path.relative(fs.realpathSync(existing.rootPath), fs.realpathSync(rootPath))) {
      if (options.folderConflict === 'skip') return currentEntries;
      throw new Error(`A local project with this ID is already open at ${existing.rootPath}`);
    }
    const effectiveOrigin = relocated && !fs.existsSync(existing.rootPath) ? origin : storedOrigin(existing) ?? origin;
    const nextEntry = normalizeRecentWorkspaceEntry({
      id: record.id,
      name: record.name,
      rootPath,
      lastOpenedAt: Date.now(),
      missing: !fs.existsSync(rootPath),
      ...effectiveOrigin,
    });
    const entries = currentEntries.filter((entry) => entry.id !== record.id);
    const next = sortRecentWorkspaces([nextEntry, ...entries]);
    writeRecentWorkspaces(settingsRoot, next);
    return next;
  });
}

export function removeWorkspaceReference(settingsRoot: string, projectId: string): RecentWorkspaceEntry[] {
  return withRegistryLock(settingsRoot, () => {
    const next = readRecentWorkspaceEntries(settingsRoot).filter((entry) => entry.id !== projectId);
    writeRecentWorkspaces(settingsRoot, next);
    return next;
  });
}

/** The callback performs the directory switch while competing registry writers are excluded. */
export async function relocateRecentWorkspace(
  settingsRoot: string, projectId: string, previous: string, next: string, name: string,
  move: () => void, undoMove: () => void,
): Promise<void> {
  const commit = () => {
    const entries = readRecentWorkspaceEntries(settingsRoot);
    const entry = entries.find(item => item.id === projectId);
    if (!entry || path.resolve(entry.rootPath) !== previous) throw new Error('项目位置已变化，请重新打开项目');
    if (entries.some(item => item.id !== projectId && !path.relative(item.rootPath, next))) {
      throw new Error('目标文件夹已属于另一个项目');
    }
    move();
    try {
      entry.rootPath = next;
      entry.name = name;
      entry.missing = false;
      writeRecentWorkspaces(settingsRoot, entries);
    } catch (error) {
      undoMove();
      throw error;
    }
  };
  // Contending headless clients must not stall the desktop's event loop.
  const deadline = performance.now() + workspaceLockTimeoutMs;
  for (;;) {
    try { return withRegistryLock(settingsRoot, commit, false); }
    catch (error) {
      if (!(error instanceof WorkspaceLockBusy)) throw error;
      if (performance.now() >= deadline) throw error;
      await delay(15);
    }
  }
}
