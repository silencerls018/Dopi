// Drain accepted project operations, then exclude new ones during a destructive reset.
const resetting = new Set<string>();
const operations = new Map<string, Set<Promise<unknown>>>();
const folderMoves = new Map<string, Promise<void>>();

export class ProjectFolderBusy extends Error {}

export function assertProjectNotResetting(projectId: string): void {
  if (resetting.has(projectId)) throw new ProjectFolderBusy('当前项目正在清空记录，请稍候');
}

export function hasPendingProjectOperations(projectId: string): boolean {
  return (operations.get(projectId)?.size ?? 0) > 0;
}

export async function withProjectOperation<T>(projectId: string, action: () => Promise<T>): Promise<T> {
  while (folderMoves.has(projectId)) await folderMoves.get(projectId);
  assertProjectNotResetting(projectId);
  const pending = operations.get(projectId) ?? new Set<Promise<unknown>>();
  operations.set(projectId, pending);
  const work = Promise.resolve().then(action);
  pending.add(work);
  try { return await work; }
  finally { pending.delete(work); if (!pending.size) operations.delete(projectId); }
}

// Keep canvas editing and autosaves live. Only callers that hold the physical path
// (BOT RPCs and ZIP export) share this gate with the directory switch.
export async function withProjectFolderMove<T>(id: string, move: () => Promise<T>): Promise<T> {
  const accepted = operations.get(id);
  if (accepted?.size) await Promise.allSettled([...accepted]);
  assertProjectNotResetting(id);
  let release!: () => void;
  folderMoves.set(id, new Promise<void>(resolve => { release = resolve; }));
  let timer: NodeJS.Timeout | undefined;
  try {
    const overlapping = operations.get(id);
    if (overlapping?.size) {
      // Give overlapping background reads a chance to finish. Never hold up an
      // interactive reply needed by a longer-running operation.
      await Promise.race([Promise.allSettled([...overlapping]), new Promise<never>((_, reject) => {
        timer = setTimeout(() => reject(new ProjectFolderBusy()), 250);
      })]);
    }
    return await move();
  } finally {
    clearTimeout(timer);
    folderMoves.delete(id);
    release();
  }
}

export async function withProjectReset<T>(projectId: string, action: () => Promise<T>): Promise<T> {
  while (folderMoves.has(projectId)) await folderMoves.get(projectId);
  assertProjectNotResetting(projectId);
  resetting.add(projectId);
  try {
    await Promise.allSettled([...(operations.get(projectId) ?? [])]);
    return await action();
  } finally { resetting.delete(projectId); }
}
