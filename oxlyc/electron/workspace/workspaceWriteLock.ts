import { randomUUID } from "node:crypto";
import fs from "node:fs";
import { performance } from "node:perf_hooks";
import path from "node:path";

export class WorkspaceLockBusy extends Error {}
export const workspaceLockTimeoutMs = 3000;
const retryableLockErrors = new Set(["EEXIST", "EPERM", "EBUSY", "EACCES"]);
const lockWait = new Int32Array(new SharedArrayBuffer(4));
// Only retry removal of a marker this module has finished using. Workers can share a PID.
const pendingReleases = new Map<string, string>();

function retryRelease(dir: string, marker: string): void {
  if (pendingReleases.get(dir) !== marker) return;
  try {
    fs.unlinkSync(marker);
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ENOENT") pendingReleases.delete(dir);
    return;
  }
  pendingReleases.delete(dir);
  try {
    fs.rmdirSync(dir);
  } catch {
    /* Empty lock directories are recoverable. */
  }
}

function scheduleRelease(dir: string, marker: string, interval = 200): void {
  setTimeout(() => {
    retryRelease(dir, marker);
    if (interval < 3200 && pendingReleases.get(dir) === marker) {
      scheduleRelease(dir, marker, interval * 2);
    }
  }, interval).unref();
}

function releaseLock(dir: string, marker: string, wait: boolean): void {
  // Windows can briefly deny deletion of a just-closed file. Do not report a
  // successful rename as failed or retry the registry transaction itself.
  const unlinkOwner = () => fs.unlinkSync(marker);
  for (const remove of [unlinkOwner, () => fs.rmdirSync(dir)]) {
    for (let attempt = 0; ; attempt++) {
      try {
        remove();
        break;
      } catch (error) {
        const code = (error as NodeJS.ErrnoException).code;
        if (code === "ENOENT") break;
        if (!wait || attempt >= 4 || !code || !retryableLockErrors.has(code)) {
          if (remove === unlinkOwner) {
            pendingReleases.set(dir, marker);
            scheduleRelease(dir, marker);
          }
          console.warn(
            wait ? "[workspace] Could not release registry lock" : "[workspace] Could not release write lock",
            code,
          );
          return;
        }
        Atomics.wait(lockWait, 0, 0, 10 * (attempt + 1));
      }
    }
  }
}

function reclaimAbandonedLock(dir: string): true | undefined {
  try {
    const entries = fs.readdirSync(dir);
    if (entries.length === 0) {
      // Older builds and crashes between mkdir and owner creation leave an empty directory.
      if (Date.now() - fs.statSync(dir).mtimeMs < 30_000) return;
    } else {
      const owner = entries.length === 1 && /^(\d+)-[a-f0-9-]{36}$/.exec(entries[0]);
      if (!owner || Number(owner[1]) <= 0) return;
      try {
        process.kill(Number(owner[1]), 0);
        return;
      } catch (error) {
        if ((error as NodeJS.ErrnoException).code !== "ESRCH") return;
      }
      // Only remove the exact dead owner's marker. A later owner has a different nonce.
      fs.unlinkSync(path.join(dir, entries[0]));
    }
    fs.rmdirSync(dir);
    return true;
  } catch {
    // A competing owner may have released or replaced it. Acquisition must still succeed.
  }
}

/** The operation must be synchronous. A non-waiting caller may fail fast or retry
 * asynchronously, without holding the desktop's event loop on contention. */
export function withWorkspaceWriteLock<T>(dir: string, fn: () => T, wait: boolean, busyMessage: string): T {
  const marker = path.join(dir, process.pid + "-" + randomUUID());
  fs.mkdirSync(path.dirname(dir), { recursive: true });
  const deadline = performance.now() + workspaceLockTimeoutMs;
  for (let attempt = 0; ; attempt++) {
    // A synchronous caller may be waiting before the deferred cleanup can run.
    const pending = pendingReleases.get(dir);
    if (pending && attempt % 10 === 0) retryRelease(dir, pending);
    try {
      fs.mkdirSync(dir);
      pendingReleases.delete(dir);
      break;
    } catch (error) {
      const code = (error as NodeJS.ErrnoException).code;
      if (!code || !retryableLockErrors.has(code)) throw error;
      if (code === "EEXIST" && attempt % 50 === 0 && reclaimAbandonedLock(dir)) continue;
      if (!wait || performance.now() >= deadline || attempt >= 300) {
        throw new WorkspaceLockBusy(busyMessage, { cause: error });
      }
      Atomics.wait(lockWait, 0, 0, 10);
    }
  }
  try {
    fs.writeFileSync(marker, "", { flag: "wx" });
    // An empty lock may have been reclaimed while this process was suspended.
    const owners = fs.readdirSync(dir);
    if (owners.length !== 1 || owners[0] !== path.basename(marker)) {
      throw new WorkspaceLockBusy(busyMessage);
    }
    return fn();
  } finally {
    releaseLock(dir, marker, wait);
  }
}
