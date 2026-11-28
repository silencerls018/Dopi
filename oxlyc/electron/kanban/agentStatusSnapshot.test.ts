import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import { AGENT_STATUS_SNAPSHOT } from './agentStatusSnapshot';

const managed = path.resolve('../.runtime/hermes-venv/Scripts/python.exe');
const python = process.env.OXLYC_CREW_TEST_PYTHON || (fs.existsSync(managed) ? managed : undefined);
describe.skipIf(!python)('read-only status snapshot', () => {
  it('keeps exact parent/run/stop data, derives only verified board ownership and never promotes work', () => {
    const temporary = fs.mkdtempSync(path.join(os.tmpdir(), 'crew-status-'));
    const project = '中文项目';
    const directory = path.join(temporary, 'oxlyc-' + createHash('sha256').update(project).digest('hex').slice(0, 20));
    fs.mkdirSync(directory);
    fs.writeFileSync(path.join(directory, 'board.json'), JSON.stringify({ project_id: project }));
    const database = path.join(directory, 'kanban.db');
    try {
      const created = spawnSync(python!, ['-c', `import sqlite3,sys
with sqlite3.connect(sys.argv[1]) as c:
 c.execute('CREATE TABLE tasks(id TEXT, status TEXT,current_run_id INTEGER,project_id TEXT)')
 c.execute("INSERT INTO tasks VALUES('camera','blocked',NULL,NULL),('final','todo',NULL,NULL),('active','running',9,'another-project')")
 c.execute('CREATE TABLE task_links(parent_id TEXT,child_id TEXT)')
 c.execute("INSERT INTO task_links VALUES('camera','final')")
 c.execute('CREATE TABLE task_runs(id INTEGER,task_id TEXT,summary TEXT,status TEXT,outcome TEXT)')
 c.execute("INSERT INTO task_runs VALUES(7,'camera','output limit','blocked','blocked'),(8,'active','old failure','blocked','blocked'),(9,'active',NULL,'running',NULL)")`, database], { encoding: 'utf8', windowsHide: true });
      expect(created.status, created.stderr).toBe(0);
      const before = fs.readFileSync(database);
      const read = spawnSync(python!, ['-X', 'utf8', '-c', AGENT_STATUS_SNAPSHOT, database], { encoding: 'utf8', windowsHide: true });
      expect(read.status, read.stderr).toBe(0);
      const rows = JSON.parse(read.stdout);
      expect(rows.find((r: { id: string }) => r.id === 'final')).toMatchObject({ status: 'todo', parents: ['camera'], project_id: project });
      expect(rows.find((r: { id: string }) => r.id === 'camera')).toMatchObject({ block_reason: 'output limit', project_id: project });
      expect(rows.find((r: { id: string }) => r.id === 'active')).toMatchObject({ current_run_id: 9, project_id: 'another-project' });
      expect(rows.find((r: { id: string }) => r.id === 'active').block_reason).toBeUndefined();
      expect(fs.readFileSync(database)).toEqual(before);
    } finally { fs.rmSync(temporary, { recursive: true, force: true }); }
  });

  it('reads multiple boards in one process and isolates a missing board', () => {
    const temporary = fs.mkdtempSync(path.join(os.tmpdir(), 'crew-status-batch-'));
    const database = path.join(temporary, 'kanban.db');
    const missing = path.join(temporary, 'missing.db');
    try {
      const created = spawnSync(python!, ['-c', `import sqlite3,sys
with sqlite3.connect(sys.argv[1]) as c:
 c.execute('CREATE TABLE tasks(id TEXT, status TEXT,project_id TEXT)')
 c.execute("INSERT INTO tasks VALUES('one','running','project-one')")
 c.execute('CREATE TABLE task_links(parent_id TEXT,child_id TEXT)')
 c.execute('CREATE TABLE task_runs(id INTEGER,task_id TEXT,summary TEXT,status TEXT,outcome TEXT)')`, database], { encoding: 'utf8', windowsHide: true });
      expect(created.status, created.stderr).toBe(0);
      const read = spawnSync(python!, ['-X', 'utf8', '-c', AGENT_STATUS_SNAPSHOT, database, missing], { encoding: 'utf8', windowsHide: true });
      expect(read.status, read.stderr).toBe(0);
      const snapshots = JSON.parse(read.stdout);
      expect(snapshots[0].tasks).toMatchObject([{ id: 'one', status: 'running' }]);
      expect(snapshots[1].error).toBeTruthy();
      expect(fs.existsSync(missing)).toBe(false);
    } finally { fs.rmSync(temporary, { recursive: true, force: true }); }
  });
});
