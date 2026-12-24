import { randomUUID } from "node:crypto";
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
class RegistryBusy extends Error {}
const lockTimeoutMs = 3000
const retryableLockErrors = new Set(['EEXIST', 'EPERM', 'EBUSY', 'EACCES'])
const lockWait = new Int32Array(new SharedArrayBuffer(4))
// Only retry removal of a marker this module has finished using. Workers can share a PID.
const pendingReleases = new Map<string, string>()

function retryRegistryRelease(dir: string, marker: string): void {
  if (pendingReleases.get(dir) !== marker) return
  try {
    fs.unlinkSync(marker)
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') pendingReleases.delete(dir)
    return
  }
  pendingReleases.delete(dir)
  try { fs.rmdirSync(dir) } catch { /* Empty lock directories are recoverable. */ }
}

function scheduleRegistryRelease(dir: string, marker: string, interval = 200): void {
  setTimeout(() => {
    retryRegistryRelease(dir, marker)
    if (interval < 3200 && pendingReleases.get(dir) === marker) {
      scheduleRegistryRelease(dir, marker, interval * 2)
    }
  }, interval).unref()
}

function releaseRegistryLock(dir: string, marker: string): void {
  // Windows can briefly deny deletion of a just-closed file. Do not report a
  // successful rename as failed or retry the registry transaction itself.
  const unlinkOwner = () => fs.unlinkSync(marker)
  for (const remove of [unlinkOwner, () => fs.rmdirSync(dir)]) {
    for (let attempt = 0; ; attempt++) {
      try { remove(); break }
      catch (error) {
        const code = (error as NodeJS.ErrnoException).code
        if (code === 'ENOENT') break
        if (attempt >= 4 || !code || !retryableLockErrors.has(code)) {
          if (remove === unlinkOwner) {
            pendingReleases.set(dir, marker)
            scheduleRegistryRelease(dir, marker)
          }
          console.warn('[workspace] Could not release registry lock', code)
          return
        }
        Atomics.wait(lockWait, 0, 0, 10 * (attempt + 1))
      }
    }
  }
}

function reclaimAbandonedLock(dir: string): void {
  try {
    const entries = fs.readdirSync(dir)
    if (entries.length === 0) {
      // Older builds and crashes between mkdir and owner creation leave an empty directory.
      if (Date.now() - fs.statSync(dir).mtimeMs < 30_000) return
    } else {
      const owner = entries.length === 1 && /^(\d+)-[a-f0-9-]{36}$/.exec(entries[0])
      if (!owner || Number(owner[1]) <= 0) return
      try {
        process.kill(Number(owner[1]), 0)
        return
      } catch (error) {
        if ((error as NodeJS.ErrnoException).code !== 'ESRCH') return
      }
      // Only remove the exact dead owner's marker. A later owner has a different nonce.
      fs.unlinkSync(path.join(dir, entries[0]))
    }
    fs.rmdirSync(dir)
  } catch {
    // A competing owner may have released or replaced it. Acquisition must still succeed.
  }
}

function withRegistryLock<T>(settingsRoot: string, fn: () => T, wait = true): T {
  const dir = recentWorkspacesPath(settingsRoot) + '.lock'
  const marker = path.join(dir, process.pid + '-' + randomUUID())
  fs.mkdirSync(settingsRoot, { recursive: true })
  const deadline = performance.now() + lockTimeoutMs
  for (let attempt = 0; ; attempt++) {
    // A synchronous caller may be waiting before the deferred cleanup can run.
    const pending = pendingReleases.get(dir)
    if (pending && attempt % 10 === 0) retryRegistryRelease(dir, pending)
    try {
      fs.mkdirSync(dir)
      pendingReleases.delete(dir)
      break
    } catch (error) {
      const code = (error as NodeJS.ErrnoException).code
      if (!code || !retryableLockErrors.has(code)) throw error
      if (code === 'EEXIST' && attempt % 50 === 0) reclaimAbandonedLock(dir)
      if (!wait || performance.now() >= deadline || attempt >= 300) {
        throw new RegistryBusy('项目列表正在写入，请稍后重试', { cause: error })
      }
      Atomics.wait(lockWait, 0, 0, 10)
    }
  }
  try {
    fs.writeFileSync(marker, '', { flag: 'wx' })
    // An empty lock may have been reclaimed while this process was suspended.
    const owners = fs.readdirSync(dir)
    if (owners.length !== 1 || owners[0] !== path.basename(marker)) {
      throw new RegistryBusy('项目列表正在写入，请稍后重试')
    }
    return fn()
  } finally {
    releaseRegistryLock(dir, marker)
  }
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
  const deadline = performance.now() + lockTimeoutMs;
  for (;;) {
    try { return withRegistryLock(settingsRoot, commit, false); }
    catch (error) {
      if (!(error instanceof RegistryBusy)) throw error;
      if (performance.now() >= deadline) throw error;
      await delay(15);
    }
  }
}
