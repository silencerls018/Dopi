// Read-only reproduction against an explicitly selected project board.
// Requires Node with node:sqlite. Never claims/completes tasks or calls providers.
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import vm from 'node:vm';
import { DatabaseSync } from 'node:sqlite';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';
const require = createRequire(import.meta.url);
const { build } = createRequire(require.resolve('vite/package.json'))('esbuild');
const root = fileURLToPath(new URL('../', import.meta.url));
const [directory, taskId] = process.argv.slice(2);
if (!directory || !/^t_[\w-]+$/.test(taskId || '')) throw new Error('Usage: node scripts/replay-crew-draft.mjs <board-directory> <task-id>');
const board = path.resolve(directory);
const database = path.join(board, 'kanban.db');
const draftFile = path.join(board, 'drafts', `${taskId}.json`);
const original = fs.readFileSync(draftFile, 'utf8');
const draft = JSON.parse(original);
const db = new DatabaseSync(database, { readOnly: true });
let tasks;
try {
  tasks = db.prepare('SELECT * FROM tasks').all().map(task => ({ ...task,
    parents: db.prepare('SELECT parent_id FROM task_links WHERE child_id=?').all(task.id).map(row => row.parent_id),
    runs: db.prepare('SELECT * FROM task_runs WHERE task_id=? ORDER BY id DESC LIMIT 1').all(task.id),
  }));
} finally { db.close(); }
if (!tasks.some(task => task.id === taskId)) throw new Error('Task not found on selected board');
const input = JSON.stringify({ taskId, tasks, result: typeof draft.result === 'string' ? JSON.parse(draft.result) : draft.result,
  metadata: draft.metadata, workerSessionId: 'read-only-contract-replay' });
function replay(code) {
  let output = '';
  vm.runInNewContext(code, { require: name => name === 'node:fs' ? { ...fs, readFileSync: (file, ...args) => file === 0 ? input : fs.readFileSync(file, ...args) } : require(name),
    process: { env: {}, stdout: { write: text => { output += text; } }, exitCode: 0, cwd: () => root },
    Buffer, structuredClone, console, __dirname: root, __filename: 'contract-replay.cjs', module: { exports: {} }, exports: {} }, { timeout: 20000 });
  const result = JSON.parse(output);
  return { ok: result.ok, errors: result.ok ? [] : result.issues,
    warnings: result.ok ? result.metadata?.delivery_warnings?.length ?? 0 : 0,
    warningCodes: result.ok ? Object.fromEntries([...new Set((result.metadata?.delivery_warnings ?? []).map(issue => issue.code))]
      .map(code => [code, result.metadata.delivery_warnings.filter(issue => issue.code === code).length])) : {} };
}
const bundled = fs.readFileSync(path.join(root, 'resources/hermes-plugins/oxlyc-project-board/crew-gate.cjs'), 'utf8');
const compiled = await build({ entryPoints: [path.join(root, 'electron/kanban/crewSubmissionCli.ts')], write: false,
  bundle: true, platform: 'node', format: 'cjs', target: 'node20',
  plugins: [{ name: 'standalone-electron', setup(build) {
    build.onResolve({ filter: /^electron$/ }, () => ({ path: 'electron', namespace: 'standalone' }));
    build.onLoad({ filter: /.*/, namespace: 'standalone' }, () => ({ contents: 'export const app = {}; export const ipcMain = {};', loader: 'js' }));
  } }],
});
console.log(JSON.stringify({ taskId, sourceSha256: crypto.createHash('sha256').update(original).digest('hex'),
  bundled: replay(bundled), source: replay(compiled.outputFiles[0].text),
  draftUnchanged: fs.readFileSync(draftFile, 'utf8') === original,
  scope: 'Validation only; no task status, native receipt, final prompt or model call was created.' }, null, 2));
