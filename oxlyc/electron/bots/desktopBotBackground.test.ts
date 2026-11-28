import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { expect, it, vi } from 'vitest';
import { DESKTOP_BOT_SNAPSHOT } from './desktopBotSnapshot';
vi.mock('../projects/repository', () => ({ projectDirById: () => null }));
vi.mock('../ai/hermes/runtimeManager', () => ({ resolveManagedHermesLaunch: () => null }));
import { projectBackgroundWork } from './desktopBotBackground';
import { mergeDesktopBotBannerStatus } from './desktopBotBannerStatus';

const runtime = JSON.parse(fs.readFileSync('hermes-runtime.json', 'utf8')).venvDirectory;
const python = path.resolve('../.runtime', runtime, 'Scripts/python.exe');
const setup = String.raw`
import sqlite3,sys,json,os,time,hashlib
from pathlib import Path
import psutil
base=Path(sys.argv[1]); mode=sys.argv[3]; dm=Path(sys.argv[5]).resolve()
did=hashlib.sha256(str(dm).encode()).hexdigest()
for role in ['film-director','gaffer']:
 h=base/'profiles'/role; h.mkdir(parents=True)
 c=sqlite3.connect(h/'state.db')
 c.execute('CREATE TABLE sessions(id TEXT,parent_session_id TEXT,last_activity_at REAL,last_activity_description TEXT)')
 c.execute('CREATE TABLE messages(id INTEGER,session_id TEXT,role TEXT,content TEXT,timestamp REAL,tool_name TEXT,display_kind TEXT)')
 c.execute('INSERT INTO sessions VALUES(?,?,?,?)',('s',None,time.time(),'waiting for stream response'))
 if mode=='usage':
  for col in ['input_tokens','output_tokens','message_count','archived','started_at']:
   c.execute('ALTER TABLE sessions ADD COLUMN '+col+' INTEGER DEFAULT 0')
  c.execute('UPDATE sessions SET input_tokens=1200,output_tokens=300,message_count=2,started_at=20')
  for sid,parent,messages,archived,started in [('child','s',2,0,20),('archived',None,2,1,20),('empty',None,0,0,20),('before-reset',None,2,0,5)]:
   c.execute('INSERT INTO sessions VALUES(?,?,?,?,?,?,?,?,?)',(sid,parent,0,'',9000,1000,messages,archived,started))
 if role=='film-director':
  ack=dict(status='queued',to='@gaffer',delivery_id=did,process_id='proc_test')
  c.execute('INSERT INTO messages VALUES(1,?,?,?,?,?,?)',('s','tool',json.dumps(ack),time.time()-5,'message_agent',None))
  if mode in ['completed','unrelated-session']:
   c.execute('INSERT INTO messages VALUES(2,?,?,?,?,?,?)',('s' if mode=='completed' else 'other','user','[IMPORTANT: Background process proc_test completed normally (exit code 0).\nCommand: native\nOutput:\ndone]',time.time(),None,'process_complete'))
 c.commit();c.close()
 if role=='gaffer':
  (h/'runtime').mkdir()
  lease=dict(pid=os.getpid(),process_start_time=psutil.Process().create_time() + (100 if mode in ['pid-reused','live-dead'] else 0),session_id='s',surface='cli',lease_id='lease')
  (h/'runtime/active_sessions.json').write_text(json.dumps(dict(entries=[lease])))
  if mode=='corrupt': (h/'runtime/active_sessions.json').write_text('broken')
  if mode.startswith('live-'):
   ticket=dict(delivery_id=did,profile_home=str(h.resolve()),session_id='s',lease_id='lease',status='settled' if mode=='live-settled' else 'claimed',completed_at=time.time_ns())
   (h/'runtime/bot_live_delivery').mkdir()
   (h/'runtime/bot_live_delivery'/(did+'.json')).write_text(json.dumps(ticket))
`;

it.skipIf(!fs.existsSync(python)).each([['running', 'model'], ['pid-reused', 'unknown'], ['completed', 'responded'], ['unrelated-session', 'model'], ['corrupt', null], ['live-running', 'model'], ['live-dead', 'unknown'], ['live-settled', 'responded']])('observes real CLI lease identity for %s and leaves native state unchanged', (mode, state) => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'bot-snapshot-'));
    try {
      const script = setup + '\n' + DESKTOP_BOT_SNAPSHOT;
      const result = spawnSync(python, ['-c', script, dir, '0', mode!, mode!.startsWith('live-') ? '--fixture-only' : '--query-file', path.join(dir, 'dm.txt')], { encoding: 'utf8', windowsHide: true, timeout: 15_000 });
      expect(result.status, result.stderr).toBe(0);
      const snapshot = JSON.parse(result.stdout);
      if (state) expect(snapshot.items[0].state).toBe(state);
      else expect(snapshot.errors).toEqual(['gaffer']);
      const registry = fs.readFileSync(path.join(dir, 'profiles/gaffer/runtime/active_sessions.json'), 'utf8');
      expect(mode === 'corrupt' ? registry === 'broken' : JSON.parse(registry).entries.length === 1).toBe(true);
    } finally { fs.rmSync(dir, { recursive: true, force: true }); }
}, 20_000);

it.skipIf(!fs.existsSync(python))('restores official main-session usage without counting archived, child, empty or pre-reset sessions', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'bot-usage-'));
  try {
    const result = spawnSync(python, ['-c', setup + '\n' + DESKTOP_BOT_SNAPSHOT, dir, '10000', 'usage', '--fixture-only', path.join(dir, 'dm.txt')], { encoding: 'utf8', windowsHide: true, timeout: 15_000 });
    expect(result.status, result.stderr).toBe(0);
    const snapshot = JSON.parse(result.stdout);
    expect(snapshot.usage).toEqual(Object.fromEntries(['film-director', 'gaffer'].map(role => [role, { available: true, inputTokens: 1200, outputTokens: 300, totalTokens: 1500 }])));
    expect(snapshot.errors).toEqual([]);
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
});

it('shows waiting director and unopened peer without inventing completion or a usable foreground stop route', () => {
  const items = [{ sender: 'film-director', senderSession: 's', profile: 'gaffer', sessionId: 'peer', deliveryId: 'd', processId: 'p', state: 'model', updatedAt: 10 }];
  const rows = projectBackgroundWork({ items, errors: [] }, 'a', '/a');
  const banner = mergeDesktopBotBannerStatus([], 'a', rows);
  expect(banner.find(row => row.assignee === 'gaffer')).toMatchObject({ botLabel: '等待模型响应', status: 'working', botCanStop: false });
  expect(banner.find(row => row.assignee === 'film-director')).toMatchObject({ botLabel: '等待岗位回复' });
  expect(banner.every(row => row.tasks.length === 0)).toBe(true);
  const done = projectBackgroundWork({ items: [{ ...items[0], state: 'responded' }], errors: [] }, 'a', '/a');
  expect(done).toHaveLength(1);
  expect(done[0]).toMatchObject({ busy: false, outcome: 'responded' });
  const uncertain = projectBackgroundWork({ items: [{ ...items[0], state: 'unknown' }], errors: [] }, 'a', '/a');
  expect(uncertain.every(row => !row.busy)).toBe(true);
  expect(mergeDesktopBotBannerStatus([], 'a', uncertain).find(row => row.assignee === 'gaffer')).toMatchObject({ status: 'blocked', botLabel: '状态待核实' });
  const oldForeground = { ...done[0], background: false, updatedAt: 1, label: undefined };
  expect(mergeDesktopBotBannerStatus([], 'a', [oldForeground, ...done]).find(row => row.assignee === 'gaffer')?.botLabel).toBe('已回复');
});
