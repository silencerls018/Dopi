export type HermesProcessRow = { pid: number; ppid: number; worker: boolean };

/** A dispatcher worker owns a separate Kanban lease. A configuration reload
 * may stop the gateway/venv launcher, but must leave that whole worker branch. */
export function reloadProcessIds(root: number, rows: readonly HermesProcessRow[]): number[] {
  const targets = new Set([root]);
  for (let changed = true; changed;) {
    changed = false;
    for (const row of rows) {
      if (row.worker || targets.has(row.pid) || !targets.has(row.ppid)) continue;
      targets.add(row.pid); changed = true;
    }
  }
  return [...targets];
}
