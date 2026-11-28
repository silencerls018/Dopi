import { spawnHermesPython as spawn, spawnHermesPythonSync as spawnSync } from '../ai/hermes/portableRuntimeProcess';
import fs from "node:fs";
import path from "node:path";
import { hermesRuntimeManager, resolveManagedHermesLaunch, type ManagedHermesLaunch } from "../ai/hermes/runtimeManager";

// Use the managed runtime's domain API, not version-specific CLI flags. No model is invoked.
export const STOP_WORKER_SCRIPT = String.raw`
import json, sqlite3, sys
from pathlib import Path
import psutil
from hermes_cli import kanban_db as kb

def stop(request):
    db = Path(request['databasePath'])
    if not db.is_file():
        raise RuntimeError('任务所属看板不存在')
    conn = sqlite3.connect(db.as_uri() + '?mode=rw', uri=True, isolation_level=None, timeout=10)
    conn.row_factory = sqlite3.Row
    try:
        task_id = request['taskId']
        row = conn.execute('SELECT * FROM tasks WHERE id = ?', (task_id,)).fetchone()
        if row is None:
            raise RuntimeError('任务不存在')
        if request.get('assignee') and row['assignee'] != request['assignee']:
            raise RuntimeError('任务所属角色已改变，请刷新后重试')
        expected = request.get('expectedRunId')
        if not isinstance(expected, int) or expected <= 0:
            raise RuntimeError('缺少运行批次，请刷新任务状态后重试')
        run = conn.execute('SELECT * FROM task_runs WHERE id = ? AND task_id = ?', (expected, task_id)).fetchone()
        if run is None:
            raise RuntimeError('任务运行批次不存在')
        retry = row['status'] in ('blocked', 'triage') and run['summary'] == request['reason']
        if retry:
            latest = conn.execute('SELECT MAX(id) FROM task_runs WHERE task_id = ?', (task_id,)).fetchone()[0]
            if latest != expected:
                raise RuntimeError('任务已经开始新一轮运行，请刷新后重试')
        elif row['status'] != 'running' or row['current_run_id'] != expected:
            raise RuntimeError('任务已结束或运行批次已改变，请刷新后重试')
        pid = row['worker_pid'] or (run['worker_pid'] if retry else None)
        if not pid and retry:
            spawned = conn.execute("SELECT payload FROM task_events WHERE task_id = ? AND run_id = ? AND kind = 'spawned' ORDER BY id DESC LIMIT 1", (task_id, expected)).fetchone()
            if spawned:
                pid = json.loads(spawned['payload']).get('pid')
        if not pid:
            raise RuntimeError('任务正在启动、尚未登记进程，请稍后重试')
        processes = []
        try:
            worker = psutil.Process(pid)
            # A stale PID must never terminate an unrelated application.
            if ('work kanban task ' + task_id) not in worker.cmdline():
                raise RuntimeError('进程身份与任务不一致，已拒绝误停')
            processes = worker.children(recursive=True) + [worker]
        except psutil.NoSuchProcess:
            pass
        if not retry and not kb.block_task(conn, task_id, reason=request['reason'], kind='needs_input', expected_run_id=expected):
            raise RuntimeError('任务状态已改变，没有停止其他运行批次')
        errors = []
        # Kill the parent first to prevent new children, then its captured descendants.
        for process in reversed(processes):
            try:
                process.kill()
            except psutil.NoSuchProcess:
                pass
            except psutil.Error as error:
                errors.append(str(error))
        _, alive = psutil.wait_procs(processes, timeout=5)
        if alive or errors:
            raise RuntimeError('任务已暂停派发，但进程未完全退出，请重试：' + str([p.pid for p in alive]) + ' ' + '; '.join(errors))
        return {'ok': True}
    finally:
        conn.close()

try:
    print(json.dumps(stop(json.loads(sys.argv[1])), ensure_ascii=False))
except Exception as error:
    print(json.dumps({'ok': False, 'error': str(error)}, ensure_ascii=False))
    sys.exit(1)
`;

export type StopWorkerRequest = {
  databasePath: string;
  taskId: string;
  assignee?: string;
  expectedRunId: number;
  reason: string;
};

// Reuse the same checked domain operation for synchronous app-exit/project-delete paths.
export const STOP_BOARD_WORKERS_SCRIPT = STOP_WORKER_SCRIPT.slice(0, STOP_WORKER_SCRIPT.lastIndexOf("\ntry:\n    print")) + String.raw`
request = json.loads(sys.argv[1])
database = Path(request['databasePath'])
conn = sqlite3.connect(database.as_uri() + '?mode=ro', uri=True, timeout=10)
conn.row_factory = sqlite3.Row
try:
    rows = [dict(row) for row in conn.execute("SELECT id, assignee, current_run_id FROM tasks WHERE status='running'")]
finally:
    conn.close()
stopped, errors = 0, []
for row in rows:
    try:
        stop(dict(databasePath=str(database), taskId=row['id'], assignee=row['assignee'], expectedRunId=row['current_run_id'], reason=request['reason']))
        stopped += 1
    except Exception as error:
        # A task that finished while being inspected no longer needs stopping.
        with sqlite3.connect(database.as_uri() + '?mode=ro', uri=True) as check:
            current = check.execute('SELECT status FROM tasks WHERE id=?', (row['id'],)).fetchone()
        if current and current[0] in ('done', 'archived', 'cancelled', 'failed'):
            continue
        errors.append(row['id'] + ': ' + str(error))
print(json.dumps(dict(ok=not errors, stopped=stopped, errors=errors), ensure_ascii=False))
sys.exit(1 if errors else 0)
`;

export function stopBoardWorkersSync(
  databasePath: string,
  reason: string,
  launch: ManagedHermesLaunch,
  env: NodeJS.ProcessEnv,
): { ok: boolean; stopped: number; error?: string } {
  const result = hermesRuntimeManager.withRuntimeMaintenance(() => spawnSync(stopWorkerPython(launch), ["-X", "utf8", "-c", STOP_BOARD_WORKERS_SCRIPT,
    JSON.stringify({ databasePath: path.resolve(databasePath), reason })], {
    cwd: launch.cwd, env: { ...env, PYTHONIOENCODING: "utf-8" }, shell: false,
    windowsHide: true, encoding: "utf8", timeout: 30_000,
  }));
  try {
    const parsed = JSON.parse(result.stdout.trim().split(/\r?\n/).at(-1) || "{}");
    return { ok: result.status === 0 && parsed.ok === true,
      stopped: typeof parsed.stopped === "number" ? parsed.stopped : 0,
      error: Array.isArray(parsed.errors) && parsed.errors.length ? parsed.errors.join("; ") :
        result.status !== 0 ? result.error?.message || result.stderr.slice(-500) || "无法确认后台任务停止" : undefined };
  } catch {
    return { ok: false, stopped: 0, error: result.error?.message || result.stderr.slice(-500) || "无法确认后台任务停止" };
  }
}

export function stopWorkerPython(launch: ManagedHermesLaunch, platform = process.platform, exists = fs.existsSync): string {
  if (launch.args[0] === "-m") return launch.command;
  const paths = platform === "win32" ? path.win32 : path.posix;
  const python = paths.join(paths.dirname(launch.command), platform === "win32" ? "python.exe" : "python");
  if (!exists(python)) throw new Error("找不到 Hermes 配套 Python，无法安全停止任务");
  return python;
}

export async function stopKanbanWorker(request: StopWorkerRequest, options: { env?: NodeJS.ProcessEnv; homeDir?: string } = {}): Promise<{ ok: boolean; error?: string }> {
  try {
    const launch = resolveManagedHermesLaunch(options);
    if (!launch) return { ok: false, error: "Hermes 未安装，无法停止任务" };
    const env: NodeJS.ProcessEnv = { ...(options.env ?? process.env), PYTHONIOENCODING: "utf-8" };
    if (launch.pythonPathEntry) env.PYTHONPATH = [launch.pythonPathEntry, env.PYTHONPATH].filter(Boolean).join(path.delimiter);
    return await new Promise((resolve) => {
      const child = spawn(stopWorkerPython(launch), ["-X", "utf8", "-c", STOP_WORKER_SCRIPT, JSON.stringify(request)], {
        cwd: launch.cwd, env, shell: false, windowsHide: true,
      });
      let stdout = "";
      let stderr = "";
      child.stdout?.on("data", (data: Buffer) => { stdout += data.toString("utf8"); });
      child.stderr?.on("data", (data: Buffer) => { stderr += data.toString("utf8"); });
      const timer = setTimeout(() => {
        child.kill();
        resolve({ ok: false, error: "停止操作超时，尚未确认进程退出，请重试" });
      }, 25_000);
      child.on("error", (error) => {
        clearTimeout(timer);
        resolve({ ok: false, error: error.message });
      });
      child.on("close", (code) => {
        clearTimeout(timer);
        try {
          const result = JSON.parse(stdout.trim().split(/\r?\n/).at(-1) || "{}");
          resolve({ ok: code === 0 && result.ok === true, error: result.error || (code !== 0 ? stderr.slice(-500) || "停止任务失败" : undefined) });
        } catch {
          resolve({ ok: false, error: stderr.slice(-500) || "无法确认停止结果" });
        }
      });
    });
  } catch (error) {
    return { ok: false, error: error instanceof Error ? error.message : String(error) };
  }
}
