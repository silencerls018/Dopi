import fs from "node:fs";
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

/**
 * 跨进程锁：把注册表的「读→改→写」串行化。根因（2026-06-30 钉死，确定性复现：两进程各写 60 条→丢 60 条）——
 * rememberWorkspace 是无锁 read-modify-write，多个 headless host / app 同时建项目时各读旧表、各写自己那条 →
 * 后写覆盖先写 → 条目丢 → readProject 找不到 →「项目不存在」。多 agent 并发驱动 + app 同时跑必中。
 * 用原子 mkdir 做锁（跨进程有效），自旋退避；3s 上限 + 陈旧锁兜底，绝不死等（最坏退化回原无锁行为）。
 */
class RegistryBusy extends Error {}

function withRegistryLock<T>(settingsRoot: string, fn: () => T, wait = true): T {
  const lockDir = `${recentWorkspacesPath(settingsRoot)}.lock`;
  const spin = new Int32Array(new SharedArrayBuffer(4));
  const deadline = Date.now() + 3000;
  let locked = false;
  for (;;) {
    try {
      fs.mkdirSync(lockDir);
      locked = true;
      break;
    } catch (error) {
      if (!wait) {
        if ((error as NodeJS.ErrnoException).code === "EEXIST") throw new RegistryBusy();
        throw error;
      }
      if ((error as NodeJS.ErrnoException).code !== "EEXIST") break; // 锁机制异常→不阻塞，退化回无锁
      if (Date.now() > deadline) {
        // 陈旧锁兜底：持锁进程崩溃残留 → 超时夺锁，绝不永久死等。
        try {
          fs.rmSync(lockDir, { recursive: true, force: true });
          fs.mkdirSync(lockDir);
          locked = true;
        } catch {
          /* 夺锁失败也继续（最坏=退化回原行为，不卡死） */
        }
        break;
      }
      Atomics.wait(spin, 0, 0, 10); // 同步退避 10ms 再抢
    }
  }
  try {
    return fn();
  } finally {
    if (locked) {
      try {
        fs.rmdirSync(lockDir);
      } catch {
        /* 已释放 */
      }
    }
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
  const deadline = Date.now() + 3000;
  for (;;) {
    try { return withRegistryLock(settingsRoot, commit, false); }
    catch (error) {
      if (!(error instanceof RegistryBusy)) throw error;
      if (Date.now() >= deadline) throw new Error('项目列表正在写入，请稍后重试', { cause: error });
      await delay(15);
    }
  }
}
