import { createHash } from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import type { MusicImport, MusicTarget } from "./musicContract";

export type MusicImportResult = { imported: boolean; queued: boolean; canvasName?: string };
type Dependencies = {
  pending: MusicImport[];
  persist: (items: MusicImport[]) => void;
  target: () => Promise<MusicTarget>;
  deliver: (item: MusicImport) => Promise<{ canvasName: string }>;
  publish: (message: string) => void;
};

/** Keep captured destinations and reuse import IDs when a delivery is retried. */
export function createMusicImportQueue(deps: Dependencies) {
  const pending = deps.pending;
  const delivered = new Map<string, string>();
  let running: Promise<void> | undefined;
  const key = (item: MusicImport) => `${item.target?.projectId}:${item.target?.canvasId}:${item.id}`;
  async function captureTarget(): Promise<MusicTarget | undefined> {
    try { return await deps.target(); } catch { return undefined; }
  }
  function flush(): Promise<void> {
    if (running) return running;
    running = (async () => {
      const attempted = new Set<MusicImport>();
      // A closed project must not block imports to another open project.
      for (let item = pending.find((entry) => !attempted.has(entry)); item; item = pending.find((entry) => !attempted.has(entry))) {
        attempted.add(item);
        try {
          if (!item.target) {
            item.target = await deps.target();
            deps.persist(pending);
          }
          const result = await deps.deliver(item);
          delivered.set(key(item), result.canvasName);
          pending.splice(pending.indexOf(item), 1);
          deps.persist(pending);
          deps.publish(`已添加到画布「${result.canvasName}」的声音组`);
        } catch { /* Persisted for the next reconnect, with its destination unchanged. */ }
      }
    })().finally(() => { running = undefined; });
    return running;
  }
  async function enqueue(input: Omit<MusicImport, "id">): Promise<MusicImportResult> {
    const filePath = path.resolve(input.filePath);
    const stat = fs.statSync(filePath);
    if (!stat.isFile() || !/\.(mp3|wav|ogg|m4a|aac|flac|aiff|aif|opus)$/i.test(filePath)) throw new Error("请选择可用的音乐文件。");
    if (stat.size > 200 * 1024 * 1024) throw new Error("音乐文件不能超过 200 MB。");
    const item = { ...input, filePath, id: createHash("sha256").update(`${filePath}:${stat.size}:${stat.mtimeMs}`).digest("hex") };
    const previous = delivered.get(key(item));
    if (previous) return { imported: true, queued: false, canvasName: previous };
    const existing = pending.find((entry) => key(entry) === key(item));
    const queued = existing || item;
    if (!existing) {
      pending.push(item);
      deps.persist(pending);
    }
    await flush();
    const canvasName = delivered.get(key(queued));
    return canvasName ? { imported: true, queued: false, canvasName } : { imported: false, queued: true };
  }
  return { captureTarget, enqueue, flush };
}
