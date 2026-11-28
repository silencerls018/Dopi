import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { hermesTestRuntime } from '../../tests/helpers/hermesRuntime.mjs';

const { coordinator, activeWork } = vi.hoisted(() => ({
  coordinator: { clearProject: vi.fn(), getLedger: () => ({ entries: [] }) }, activeWork: vi.fn(() => [] as { projectId: string }[]),
}));
vi.mock('electron', () => ({ app: { getPath: () => os.tmpdir(), getAppPath: () => process.cwd() } }));
vi.mock('../ai/hermes/agentChatIpc', () => ({ listActiveAgentWork: activeWork, hasUnsettledProjectAgentWork: () => false, clearProjectAgentHistory: vi.fn() }));
vi.mock('../ai/hermes/runtimeManager', () => ({ resolveManagedHermesLaunch: () => ({
  command: runtime.python, args: ['-m'], cwd: runtime.sourceRoot, pythonPathEntry: runtime.sourceRoot,
}), hermesRuntimeManager: { stopHomeDesktop: vi.fn(async () => {}) } }));
vi.mock('../kanban/promptExportLedger', () => ({ createPromptExportLedgerStore: () => coordinator }));
import { resetProjectTaskHistory } from './projectTaskReset';
import { createProject, projectDirById, readProject, saveProject } from './repository';
import { withProjectOperation } from './projectResetGuard';
import { projectBoardContext } from '../kanban/projectBoard';
import { beginDesktopBotMutation, resetDesktopBotWorkStateForTests, trackDesktopBotSession, observeDesktopBotEvent, trackDesktopBotGroups, forgetDesktopBotGroups, hasProjectDesktopBotWork, listDesktopBotSessionWork } from '../bots/desktopBotWorkState';

const runtime = hermesTestRuntime();
const python = runtime.python;
function run(script: string, args: unknown[] = []) {
  const result = spawnSync(python, ['-X', 'utf8', '-c', script, ...args.map((value) => JSON.stringify(value))], { encoding: 'utf8', windowsHide: true, timeout: 15_000 });
  if (result.status !== 0) throw new Error(`Python/SQLite fixture failed: ${JSON.stringify({
    status: result.status,
    signal: result.signal,
    error: result.error ? { message: result.error.message, code: (result.error as NodeJS.ErrnoException).code } : null,
    stderr: result.stderr || '',
  })}`, { cause: result.error });
  return result.stdout.trim() ? JSON.parse(result.stdout.trim()) : null;
}
function seed(databasePath: string, records: unknown[][]) {
  fs.mkdirSync(path.dirname(databasePath), { recursive: true });
  run(`import json,sqlite3,sys\ndb,rows=json.loads(sys.argv[1]),json.loads(sys.argv[2])\nconn=sqlite3.connect(db)\nconn.execute('CREATE TABLE tasks(id TEXT PRIMARY KEY,project_id TEXT,session_id TEXT,body TEXT,status TEXT,worker_pid INTEGER)')\nconn.executemany('INSERT INTO tasks VALUES(?,?,?,?,?,?)',rows)\nfor table in ('task_comments','task_runs','task_events','task_attachments','kanban_notify_subs'):\n conn.execute('CREATE TABLE '+table+'(id INTEGER PRIMARY KEY AUTOINCREMENT,task_id TEXT,value TEXT)')\n conn.executemany('INSERT INTO '+table+'(task_id,value) VALUES(?,?)',[(row[0],row[0]) for row in rows])\nconn.execute('CREATE TABLE task_links(parent_id TEXT,child_id TEXT,PRIMARY KEY(parent_id,child_id))')\nconn.execute('INSERT INTO task_links VALUES(?,?)',(rows[0][0],rows[-1][0]))\nconn.commit();conn.close()`, [databasePath, records]);
}
function tableRows(databasePath: string, tables: string[]) {
  return run(`import json,sqlite3,sys\nconn=sqlite3.connect(json.loads(sys.argv[1]));conn.row_factory=sqlite3.Row\nprint(json.dumps({table:[dict(row) for row in conn.execute('SELECT * FROM '+table)] for table in json.loads(sys.argv[2])}));conn.close()`, [databasePath, tables]);
}
const rows = (databasePath: string, table = 'tasks') => tableRows(databasePath, [table])[table];

// Each case starts real Python/SQLite processes (each bounded at 15 seconds).
// Keep a local integration budget instead of the 5-second in-memory unit default.
describe('project task reset with real SQLite and project files', { timeout: 30_000 }, () => {
  let root: string;
  beforeEach(() => {
    root = fs.mkdtempSync(path.join(os.tmpdir(), 'oxlyc-task-reset-'));
    vi.stubEnv('OXLYC_PROJECTS_DIR', path.join(root, 'projects'));
    vi.stubEnv('OXLYC_SETTINGS_DIR', path.join(root, 'settings'));
    vi.stubEnv('HERMES_HOME', path.join(root, 'hermes'));
    coordinator.clearProject.mockReset(); activeWork.mockReset(); activeWork.mockReturnValue([]);
    resetDesktopBotWorkStateForTests();
  });
  afterEach(() => { vi.restoreAllMocks(); vi.unstubAllEnvs(); fs.rmSync(root, { recursive: true, force: true }); });
  function fixture() {
    const canvas = { nodes: [{ id: 'keep', prompt: '已落画布', result: { url: 'oxlyc-local://keep' } }], edges: [{ id: 'edge', source: 'keep' }], groups: [], selectedNodeIds: [] };
    const payload = { generationCanvas: canvas, generationCanvases: [{ id: 'scene-1', snapshot: canvas }, { id: 'scene-2', snapshot: { ...canvas, nodes: [{ id: 'second' }] } }], generationCanvasLastSeq: 99,
      workbenchDocument: { title: '原始剧本', contentJson: { text: '保持原稿' } }, timeline: { clips: ['keep'] }, categories: [{ id: 'keep' }],
      directorPromptArchive: [{ id: 'old' }], storyboardPlan: { shots: ['old'] }, storyboardPlanCommitted: true };
    const project = createProject({ id: 'a', name: '目标项目', payload });
    const board = projectBoardContext(project.id);
    seed(board.databasePath, [['own', project.id, null, null, 'done', null]]);
    const legacy = path.join(root, 'hermes', 'kanban.db');
    seed(legacy, [['target', 'a', null, null, 'done', null], ['other', 'b', null, null, 'done', null],
      ['similar', null, null, 'project_id: aa', 'done', null], ['session', null, 'oxlyc:role:a:director:1', null, 'done', null],
      ['json', null, null, '{"project_id":"a"}', 'done', null], ['body', null, null, 'project_id: a', 'done', null]]);
    return { project, board, legacy, payload };
  }
  it('backs up and clears only the current project, including hidden task child rows, while preserving every canvas', async () => {
    const { board, legacy, payload } = fixture();
    const result = await resetProjectTaskHistory('a');
    expect(result.deletedTasks).toBe(5);
    const childTables = ['task_comments', 'task_runs', 'task_events', 'task_attachments', 'kanban_notify_subs'];
    const ownRows = tableRows(board.databasePath, ['tasks', ...childTables]);
    const legacyRows = tableRows(legacy, ['tasks', 'task_links', ...childTables]);
    expect(ownRows.tasks).toEqual([]);
    expect(legacyRows.tasks.map((row: { id: string }) => row.id)).toEqual(['other', 'similar']);
    for (const table of childTables) {
      expect(ownRows[table]).toEqual([]);
      expect(legacyRows[table].map((row: { task_id: string }) => row.task_id)).toEqual(['other', 'similar']);
    }
    expect(legacyRows.task_links).toEqual([]);
    expect(readProject('a')?.payload).toEqual({ ...payload, directorPromptArchive: [], storyboardPlan: null, storyboardPlanCommitted: false });
    expect(JSON.parse(fs.readFileSync(path.join(result.backupPath, 'project.json'), 'utf8')).payload).toEqual(payload);
    expect(rows(path.join(result.backupPath, 'kanban.db'))).toHaveLength(1);
    expect(coordinator.clearProject).toHaveBeenCalledWith('a');
  });
  it('preserves all project data while native department delivery is still running', async () => {
    const { payload } = fixture();
    const home = path.join(projectDirById('a')!, '.oxlyc/hermes-bots-native/profiles/film-director');
    fs.mkdirSync(home, { recursive: true });
    fs.writeFileSync(path.join(home, 'processes.json'), JSON.stringify([{ pid: process.pid, pid_scope: 'host' }]));
    await expect(resetProjectTaskHistory('a')).rejects.toThrow('Hermes 后台会话');
    expect(readProject('a')?.payload).toEqual(payload);
    fs.writeFileSync(path.join(home, 'processes.json'), '[]');
    expect((await resetProjectTaskHistory('a')).deletedTasks).toBe(5);
  });
  it('rejects running tasks without changing project data or either board', async () => {
    const { board, legacy, payload } = fixture();
    run(`import json,sqlite3,sys\nconn=sqlite3.connect(json.loads(sys.argv[1]));conn.execute("UPDATE tasks SET status='running',worker_pid=123");conn.commit();conn.close()`, [board.databasePath]);
    await expect(resetProjectTaskHistory('a')).rejects.toThrow('运行中');
    expect(rows(board.databasePath)).toHaveLength(1);
    expect(rows(legacy)).toHaveLength(6);
    expect(readProject('a')?.payload).toEqual(payload);
  });
  it('never deletes an explicit foreign owner even with a matching legacy session hint', async () => {
    const { legacy } = fixture();
    run(`import json,sqlite3,sys\nconn=sqlite3.connect(json.loads(sys.argv[1]));conn.execute("INSERT INTO tasks VALUES('foreign-conflict','b','oxlyc:role:a:director:1','project_id: a','done',NULL)");conn.commit();conn.close()`, [legacy]);
    await resetProjectTaskHistory('a');
    expect(rows(legacy).map((row: { id: string }) => row.id)).toContain('foreign-conflict');
  });
  it('refuses a project history junction without touching its target', async () => {
    fixture();
    const home = path.join(projectDirById('a')!, '.oxlyc/hermes-bots-native');
    const foreign = path.join(root, 'foreign-history'); fs.mkdirSync(foreign); fs.writeFileSync(path.join(foreign, 'state.db'), 'keep');
    fs.symlinkSync(foreign, home, process.platform === 'win32' ? 'junction' : 'dir');
    await expect(resetProjectTaskHistory('a')).rejects.toThrow('目录链接');
    expect(fs.readFileSync(path.join(foreign, 'state.db'), 'utf8')).toBe('keep');
    fs.unlinkSync(home);
  });
  it('refuses a detached live native owner after the owned backends close', async () => {
    fixture();
    const file = path.join(projectDirById('a')!, '.oxlyc/hermes-bots-native/profiles/film-director/runtime/active_sessions.json');
    fs.mkdirSync(path.dirname(file), { recursive: true }); fs.writeFileSync(file, JSON.stringify({ entries: [{ pid: process.pid }] }));
    await expect(resetProjectTaskHistory('a')).rejects.toThrow('Hermes 后台会话');
    expect(fs.existsSync(file)).toBe(true);
  });
  it('restores only deleted rows on failure and keeps other projects concurrent inserts and updates', async () => {
    const { board, legacy, payload } = fixture();
    coordinator.clearProject.mockImplementation(() => {
      run(`import json,sqlite3,sys\nconn=sqlite3.connect(json.loads(sys.argv[1]));conn.execute("INSERT INTO tasks VALUES('new-foreign','b',NULL,NULL,'done',NULL)");conn.execute("UPDATE tasks SET body='concurrent edit' WHERE id='other'");conn.commit();conn.close()`, [legacy]);
      throw new Error('simulated ledger failure');
    });
    await expect(resetProjectTaskHistory('a')).rejects.toThrow('simulated ledger failure');
    expect(rows(board.databasePath)).toHaveLength(1);
    expect(rows(legacy)).toHaveLength(7);
    expect(rows(legacy).find((row: { id: string }) => row.id === 'other').body).toBe('concurrent edit');
    expect(rows(legacy, 'task_attachments')).toHaveLength(6);
    expect(readProject('a')?.payload).toEqual(payload);
  });
  it('guards direct role requests and official BOT turns, including a submit that is still awaiting RPC', async () => {
    fixture();
    activeWork.mockReturnValue([{ projectId: 'a' }]);
    await expect(resetProjectTaskHistory('a')).rejects.toThrow('运行中');
    activeWork.mockReturnValue([]);
    const finish = beginDesktopBotMutation('a');
    await expect(resetProjectTaskHistory('a')).rejects.toThrow('运行中');
    finish();
    trackDesktopBotSession('a', 'film-director', 'runtime', true);
    await expect(resetProjectTaskHistory('a')).rejects.toThrow('运行中');
    observeDesktopBotEvent('film-director', { type: 'message.complete', session_id: 'runtime' });
    trackDesktopBotSession('b', 'gaffer', 'other-runtime', true);
    await expect(resetProjectTaskHistory('a')).resolves.toHaveProperty('deletedTasks', 5);
  });
  it('backs up and clears all ordinary chats, archived threads and task receipts', async () => {
    fixture();
    const file = path.join(projectDirById('a')!, '.oxlyc', 'conversations.json');
    const area = { activeId: 'thread', threads: [{ id: 'thread', title: '对话', createdAt: 1, updatedAt: 2, messages: [
      { id: 'ordinary', role: 'user', content: '保留普通对话' },
      { id: 'receipt', role: 'assistant', content: '任务已保存', directorHandoff: { taskId: 'target', delivery: 'task_note' } },
    ] }] };
    fs.writeFileSync(file, JSON.stringify({ v: 3, roles: { director: { creation: area, generation: { activeId: null, threads: [] } } } }));
    const result = await resetProjectTaskHistory('a');
    expect(JSON.parse(fs.readFileSync(file, 'utf8'))).toEqual({ v: 3, roles: {}, committedProposal: null });
    expect(JSON.parse(fs.readFileSync(path.join(result.backupPath, 'conversations.json'), 'utf8')).roles.director.creation.threads[0].messages).toHaveLength(2);
  });
  it('clears native history only in this project, preserving all role memories, project facts, knowledge, media and other projects', async () => {
    const { payload } = fixture();
    createProject({ id: 'b', name: '其他项目', payload });
    const projectRoot = projectDirById('a')!;
    const write = (root: string, relative: string, value: string) => {
      const file = path.join(root, relative); fs.mkdirSync(path.dirname(file), { recursive: true }); fs.writeFileSync(file, value); return file;
    };
    const prefix = '.oxlyc/hermes-bots-native/profiles/film-director/';
    const histories = ['state.db', 'shared-state.db', 'spawn-ledger.json', 'sessions/old.jsonl', 'runtime/bot_live_delivery/old.json', 'logs/agent.log', 'cron/jobs.json', '.oxlyc-project-history-v1.json'];
    for (const name of histories) {
      write(projectRoot, prefix + name, 'old record');
      write(projectDirById('b')!, prefix + name, 'other record');
    }
    write(projectRoot, '.oxlyc/hermes-bots.json', '{"group-chats":{"old":{"log":["old"]}}}');
    write(projectRoot, '.oxlyc/crew-deliveries/run/state.json', '{"status":"done"}');
    const keep = ['config.yaml', '.env', 'SOUL.md', 'skills/custom/SKILL.md', 'images/generated.png', 'memories/MEMORY.md', 'memories/USER.md', 'backups/memories/MEMORY.md', 'wiki/knowledge.md'];
    for (const name of keep) write(projectRoot, prefix + name, 'keep');
    const facts = write(projectRoot, '.oxlyc/memory.json', '{"facts":["style"]}');
    const globalMemory = write(root, 'hermes/profiles/film-director/memories/MEMORY.md', 'global memory');
    const referenced = write(projectRoot, prefix + 'sessions/canvas-output.txt', 'canvas text');
    const { saveProject } = await import('./repository');
    const record = readProject('a')!;
    const preserved = { ...payload, generationCanvases: [{ id: 'hidden-scene', snapshot: { nodes: [{ result: { url: `oxlyc-local://asset/a/${prefix}sessions/canvas-output.txt?cache=1#preview` } }] } }] };
    saveProject('a', { ...record, payload: preserved });
    trackDesktopBotSession('a', 'film-director', 'old', true);
    observeDesktopBotEvent('film-director', { type: 'message.complete', session_id: 'old' });
    trackDesktopBotSession('b', 'gaffer', 'other', true);
    const result = await resetProjectTaskHistory('a');
    for (const name of histories) {
      expect(fs.existsSync(path.join(projectRoot, prefix, name))).toBe(false);
      expect(fs.readFileSync(path.join(result.backupPath, 'history', prefix, name), 'utf8')).toBe('old record');
      expect(fs.readFileSync(path.join(projectDirById('b')!, prefix, name), 'utf8')).toBe('other record');
    }
    for (const name of keep) expect(fs.readFileSync(path.join(projectRoot, prefix, name), 'utf8')).toBe('keep');
    expect(fs.readFileSync(facts, 'utf8')).toBe('{"facts":["style"]}');
    expect(fs.readFileSync(globalMemory, 'utf8')).toBe('global memory');
    expect(fs.readFileSync(referenced, 'utf8')).toBe('canvas text');
    expect(readProject('a')?.payload.generationCanvases).toEqual(preserved.generationCanvases);
    expect(listDesktopBotSessionWork('a')).toEqual([]);
    expect(hasProjectDesktopBotWork('b')).toBe(true);
    expect(fs.existsSync(path.join(projectRoot, '.oxlyc/hermes-bots-native/.oxlyc-history-reset.json'))).toBe(true);
  });
  it('rolls native files and conversations back if a later step fails', async () => {
    const { payload } = fixture();
    const root = projectDirById('a')!;
    const file = path.join(root, '.oxlyc/hermes-bots-native/profiles/film-director/sessions/old.jsonl');
    fs.mkdirSync(path.dirname(file), { recursive: true }); fs.writeFileSync(file, 'before');
    const conversation = path.join(root, '.oxlyc/conversations.json'); fs.writeFileSync(conversation, '{"v":3,"roles":{}}');
    const changedCanvas = { nodes: [{ id: 'edited-during-clear', prompt: 'new user edit' }], edges: [] };
    coordinator.clearProject.mockImplementation(() => {
      const latest = readProject('a')!;
      saveProject('a', { ...latest, payload: { ...latest.payload as Record<string, unknown>, generationCanvas: changedCanvas } });
      throw new Error('late failure');
    });
    await expect(resetProjectTaskHistory('a')).rejects.toThrow('late failure');
    expect(fs.readFileSync(file, 'utf8')).toBe('before');
    expect(fs.readFileSync(conversation, 'utf8')).toBe('{"v":3,"roles":{}}');
    expect(fs.existsSync(path.join(root, '.oxlyc/hermes-bots-native/.oxlyc-history-reset.json'))).toBe(false);
    expect(readProject('a')?.payload).toEqual({ ...payload, generationCanvas: changedCanvas });
  });
  it('keeps canvas edits and newly referenced outputs saved while backup runs, without blocking other projects', async () => {
    const { payload } = fixture();
    const file = path.join(projectDirById('a')!, '.oxlyc/hermes-bots-native/profiles/film-director/sessions/new-canvas-output.txt');
    fs.mkdirSync(path.dirname(file), { recursive: true }); fs.writeFileSync(file, 'keep when attached during backup');
    let release!: () => void;
    let entered!: () => void;
    const copying = new Promise<void>(resolve => { entered = resolve; });
    const proceed = new Promise<void>(resolve => { release = resolve; });
    const copyFile = fs.promises.copyFile.bind(fs.promises);
    vi.spyOn(fs.promises, 'copyFile').mockImplementation(async (source, target, flags) => {
      if (source === file) { entered(); await proceed; }
      return copyFile(source, target, flags);
    });
    const reset = resetProjectTaskHistory('a');
    await copying;
    const live = { ...payload, generationCanvas: { nodes: [{ id: 'new-live-node', result: { url: file }, position: { x: 100, y: 200 } }], edges: [] } };
    try {
      const latest = readProject('a')!;
      saveProject('a', { ...latest, payload: live });
      await expect(withProjectOperation('b', async () => 'other project usable')).resolves.toBe('other project usable');
      await expect(withProjectOperation('a', async () => 'chat')).rejects.toThrow('正在清空');
    } finally { release(); }
    await reset;
    expect(readProject('a')?.payload).toEqual({ ...live, directorPromptArchive: [], storyboardPlan: null, storyboardPlanCommitted: false });
    expect(fs.readFileSync(file, 'utf8')).toBe('keep when attached during backup');
  });
  it('retains a running group after a late stop report from another project on the same window', () => {
    trackDesktopBotGroups(7, 'a', true);
    trackDesktopBotGroups(7, 'b', true);
    trackDesktopBotGroups(7, 'a', false);
    expect(hasProjectDesktopBotWork('a')).toBe(false);
    expect(hasProjectDesktopBotWork('b')).toBe(true);
    forgetDesktopBotGroups(7);
    expect(hasProjectDesktopBotWork('b')).toBe(false);
  });
});
