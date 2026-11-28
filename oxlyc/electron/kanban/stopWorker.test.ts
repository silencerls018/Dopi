import fs from "node:fs";
import path from "node:path";
import os from 'node:os';
import { spawnSync } from "node:child_process";
import { afterAll, describe, expect, it, vi } from "vitest";
import { hermesTestRuntime } from '../../tests/helpers/hermesRuntime.mjs';
vi.mock("electron", () => ({}));
import { STOP_BOARD_WORKERS_SCRIPT, STOP_WORKER_SCRIPT, stopWorkerPython } from "./stopWorker";

describe("stop worker runtime compatibility", () => {
  it("uses the selected Python without PATH fallback", () => {
    expect(stopWorkerPython({ command: "D:\\中文 项目\\python.exe", args: ["-m", "hermes_cli.main"] })).toBe("D:\\中文 项目\\python.exe");
  });
  it.each([
    ["win32", "D:\\中文 项目\\Scripts\\hermes.exe", "D:\\中文 项目\\Scripts\\python.exe"],
    ["linux", "/opt/my app/bin/hermes", "/opt/my app/bin/python"],
    ["darwin", "/Applications/my app/bin/hermes", "/Applications/my app/bin/python"],
  ] as const)("resolves a paired interpreter on %s", (platform, command, expected) => {
    expect(stopWorkerPython({ command, args: [] }, platform, () => true)).toBe(expected);
  });
  it("fails safely when the paired interpreter is missing", () => {
    expect(() => stopWorkerPython({ command: "/opt/bin/hermes", args: [] }, "linux", () => false)).toThrow("配套 Python");
  });
});

const runtime = hermesTestRuntime();
const python = process.env.OXLYC_STOP_TEST_PYTHON || runtime.python;
const isolatedHome = fs.mkdtempSync(path.join(os.tmpdir(), 'oxlyc-stop-runtime-'));
const env = { ...runtime.env, HERMES_HOME: isolatedHome };
afterAll(() => fs.rmSync(isolatedHome, { recursive: true, force: true }));
describe("real Hermes database and harmless worker process", () => {
  it("stops all workers on exactly one board through the installed domain API", () => {
    const harness = String.raw`
import sys, tempfile, subprocess, json, os, psutil
from pathlib import Path
from hermes_cli import kanban_db as kb
from hermes_cli.kanban_db_connect import connect
from hermes_cli.kanban_db_dispatch import _set_worker_pid
with tempfile.TemporaryDirectory(prefix='oxlyc-stop-board-') as tmp:
    os.environ['HERMES_HOME'] = tmp
    database = Path(tmp) / '当前项目.db'
    other_database = Path(tmp) / '其他项目.db'
    conn, other = connect(database), connect(other_database)
    workers = []
    try:
        for board in (conn, conn, other):
            task = kb.create_task(board, title='harmless sleeper', assignee='gaffer')
            board.execute("UPDATE tasks SET status='ready' WHERE id=?", (task,))
            kb.claim_task(board, task, claimer='stop-board-test')
            process = subprocess.Popen([sys.executable, '-c', 'import time; time.sleep(120)', 'work kanban task ' + task])
            _set_worker_pid(board, task, process.pid)
            workers.append((board, task, process))
        result = subprocess.run([sys.executable, '-c', sys.argv[1], json.dumps(dict(databasePath=str(database), reason='board stop test'))], capture_output=True, text=True, encoding='utf-8', timeout=20)
        assert result.returncode == 0, result.stderr + result.stdout
        assert json.loads(result.stdout)['stopped'] == 2
        for board, task, process in workers[:2]:
            process.wait(timeout=5)
            assert kb.get_task(board, task).status == 'blocked'
        assert workers[2][2].poll() is None
        assert kb.get_task(other, workers[2][1]).status == 'running'
        print('selected board stopped; other board still running')
    finally:
        for _, _, process in workers:
            if process.poll() is None: process.kill()
            process.wait(timeout=5)
        conn.close(); other.close()
`;
    const result = spawnSync(python, ["-X", "utf8", "-c", harness, STOP_BOARD_WORKERS_SCRIPT], {
      encoding: "utf8", timeout: 30_000, windowsHide: true, env,
    });
    expect(result.status, result.stderr || result.stdout).toBe(0);
    expect(result.stdout).toContain("selected board stopped; other board still running");
  }, 35_000);

  it("rejects stale/foreign requests, stops a process tree, and leaves dependents waiting", () => {
    const harness = String.raw`
import sys, tempfile, subprocess, json, os
from pathlib import Path
exec(sys.argv[1].rsplit('\ntry:\n    print', 1)[0])
from hermes_cli.kanban_db_connect import connect
from hermes_cli.kanban_db_dispatch import _set_worker_pid
with tempfile.TemporaryDirectory(prefix='oxlyc-stop-') as tmp:
    os.environ['HERMES_HOME'] = tmp
    db = Path(tmp) / '中文 空格.db'
    conn = connect(db)
    task = kb.create_task(conn, title='stop test', assignee='gaffer')
    dependent = kb.create_task(conn, title='dependent', parents=[task])
    conn.execute("UPDATE tasks SET status = 'ready' WHERE id = ?", (task,))
    conn.execute("UPDATE tasks SET status = 'todo' WHERE id = ?", (dependent,))
    claimed = kb.claim_task(conn, task, claimer='stop-test')
    run_id = claimed.current_run_id
    code = "import subprocess,sys,time; p=subprocess.Popen([sys.executable,'-c','import time; time.sleep(120)']); print(p.pid,flush=True); time.sleep(120)"
    worker = subprocess.Popen([sys.executable, '-c', code, 'work kanban task ' + task], stdout=subprocess.PIPE, text=True)
    child_pid = int(worker.stdout.readline())
    child = psutil.Process(child_pid)
    try:
        _set_worker_pid(conn, task, worker.pid)
        request = dict(databasePath=str(db), taskId=task, expectedRunId=run_id, assignee='gaffer', reason='stop test')
        for override in [dict(expectedRunId=run_id+1), dict(assignee='cinematographer')]:
            try:
                stop(dict(request, **override))
                raise AssertionError('unsafe request accepted')
            except RuntimeError:
                pass
            assert worker.poll() is None
            assert kb.get_task(conn, task).status == 'running'
        original_block = kb.block_task
        kb.block_task = lambda *a, **kw: False
        try:
            try:
                stop(request)
                raise AssertionError('lost CAS accepted')
            except RuntimeError:
                pass
            assert worker.poll() is None
        finally:
            kb.block_task = original_block
        # Modern Hermes deliberately refuses to overwrite an already registered
        # worker. Inject a corrupt stored PID directly to exercise our guard.
        conn.execute('UPDATE tasks SET worker_pid = ? WHERE id = ?', (os.getpid(), task))
        assert kb.get_task(conn, task).worker_pid == os.getpid()
        try:
            stop(request)
            raise AssertionError('foreign PID accepted')
        except RuntimeError:
            pass
        assert worker.poll() is None
        assert kb.get_task(conn, task).status == 'running'
        conn.execute('UPDATE tasks SET worker_pid = ? WHERE id = ?', (worker.pid, task))
        assert stop(request)['ok']
        worker.wait(timeout=5)
        assert not child.is_running() or child.status() == psutil.STATUS_ZOMBIE
        assert kb.get_task(conn, task).status == 'blocked'
        assert kb.get_task(conn, dependent).status == 'todo'
        assert stop(request)['ok'], 'repeated stop should be safe'
        print('process tree stopped; stale run, wrong role, foreign PID and CAS protected; dependent remains waiting')
    finally:
        for proc in [child, psutil.Process(worker.pid) if worker.poll() is None else None]:
            if proc:
                try: proc.kill()
                except psutil.NoSuchProcess: pass
        conn.close()
`;
    const result = spawnSync(python, ["-X", "utf8", "-c", harness, STOP_WORKER_SCRIPT], { encoding: "utf8", timeout: 30_000, windowsHide: true, env });
    expect(result.status, result.stderr || result.stdout).toBe(0);
    expect(result.stdout).toContain("process tree stopped");
  }, 35_000);
});
