import { chmodSync, copyFileSync, existsSync, mkdirSync, mkdtempSync, readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import { createHash } from 'node:crypto';
import path from 'node:path';

export async function promoteLibtvCandidate(candidate: string, target: string, verify: (bin: string) => Promise<void>): Promise<string> {
  const parent = path.dirname(target);
  mkdirSync(parent, { recursive: true });
  const backup = mkdtempSync(path.join(parent, 'oxlyc-cli-backup-'));
  const previous = path.join(backup, path.basename(target));
  const staged = path.join(backup, 'candidate');
  const journal = path.join(backup, 'update.json');
  const hadPrevious = existsSync(target);
  let movedPrevious = false;
  let promoted = false;
  const log = (state: string) => writeFileSync(journal, JSON.stringify({ state, target, previous: hadPrevious ? previous : null, candidateSha256: createHash('sha256').update(readFileSync(candidate)).digest('hex'), at: new Date().toISOString() }, null, 2));
  copyFileSync(candidate, staged);
  if (process.platform !== 'win32') chmodSync(staged, 0o755);
  log('prepared');
  try {
    if (hadPrevious) { renameSync(target, previous); movedPrevious = true; }
    renameSync(staged, target);
    promoted = true;
    log('verifying');
    await verify(target);
    log('complete');
    return backup;
  } catch (error) {
    try {
      if (promoted) rmSync(target);
      if (movedPrevious) renameSync(previous, target);
      log('rolled-back');
    } catch (rollbackError) {
      throw new Error(`LibTV 更新失败且自动回滚未完成。旧组件保留在 ${previous}。${String(error)}；${String(rollbackError)}`, { cause: rollbackError });
    }
    throw new Error(`LibTV 更新失败，${hadPrevious ? '原组件已保留或恢复' : '未完成的组件已撤回'}：${error instanceof Error ? error.message : String(error)}`, { cause: error });
  } finally {
    if (existsSync(staged)) rmSync(staged);
  }
}
