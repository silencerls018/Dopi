// Drain accepted project operations, then exclude new ones during a destructive reset.
const resetting = new Set<string>();
const operations = new Map<string, Set<Promise<unknown>>>();

export function assertProjectNotResetting(projectId: string): void {
  if (resetting.has(projectId)) throw new Error('当前项目正在清空记录，请稍候');
}

export async function withProjectOperation<T>(projectId: string, action: () => Promise<T>): Promise<T> {
  assertProjectNotResetting(projectId);
  const pending = operations.get(projectId) ?? new Set<Promise<unknown>>();
  operations.set(projectId, pending);
  const work = Promise.resolve().then(action);
  pending.add(work);
  try { return await work; }
  finally { pending.delete(work); if (!pending.size) operations.delete(projectId); }
}

export async function withProjectReset<T>(projectId: string, action: () => Promise<T>): Promise<T> {
  assertProjectNotResetting(projectId);
  resetting.add(projectId);
  try {
    await Promise.allSettled([...(operations.get(projectId) ?? [])]);
    return await action();
  } finally { resetting.delete(projectId); }
}
