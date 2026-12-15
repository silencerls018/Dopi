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
  expect(done[0].summary).toBe('');
});

// A private native project with a Desktop main chat, a local DM, and delivery records.
const workFixture = String.raw`
import sqlite3, sys, json
from pathlib import Path
base = Path(sys.argv[1])
base.mkdir(parents=True)
(base/'oxlyc-project.json').write_text(json.dumps(dict(projectId='p', directory=str(base.parent.parent))))
for role in ['film-director', 'gaffer', 'cinematographer']:
    home = base/'profiles'/role
    home.mkdir(parents=True)
    db = sqlite3.connect(home/'state.db')
    db.executescript("""
    CREATE TABLE sessions(id TEXT, parent_session_id TEXT, source TEXT, created_source TEXT, chat_type TEXT,
        cwd TEXT, profile_name TEXT, hidden INTEGER, archived INTEGER, started_at REAL);
    CREATE TABLE messages(id INTEGER PRIMARY KEY, session_id TEXT, role TEXT, content TEXT, timestamp REAL,
        tool_name TEXT, tool_calls TEXT, tool_call_id TEXT, display_kind TEXT, finish_reason TEXT,
        active INTEGER, compacted INTEGER, _compressed_summary INTEGER, reasoning TEXT);
    """)
    local = role == 'cinematographer'
    db.execute("INSERT INTO sessions VALUES(?,?,?,'desktop',?,?,?,0,0,1)",
        (role, None, 'local' if local else 'desktop', 'dm' if local else None,
         str(Path.home() if local else base.parent.parent), role))
    def msg(who, text, sid=role, tool=None, calls=None, call_id=None, kind=None, finish=None, active=1, compacted=0, summary=0):
        at = db.execute('select count(*) from messages').fetchone()[0] + 10
        db.execute("INSERT INTO messages VALUES(NULL,?,?,?,?,?,?,?,?,?,?,?,?,'PRIVATE reasoning')",
            (sid, who, text, at, tool, calls, call_id, kind, finish, active, compacted, summary))
    if local:
        msg('user', '第 7 镜？\n\n--- Attached Context ---\nPRIVATE context')
        msg('assistant', 'PRIVATE intermediate', calls='[]', finish='tool_calls')
        msg('tool', 'PRIVATE result', tool='canvas')
        msg('assistant', '<think>PRIVATE thought</think>采用 35mm。', finish='stop')
        msg('user', 'PRIVATE notification', kind='process_complete')
        msg('assistant', 'PRIVATE auto-response', finish='stop')
        for flags in [dict(active=0), dict(compacted=1), dict(summary=1)]:
            msg('user', 'PRIVATE invisible', **flags)
        msg('user', 'Message from 🤖 Director (@film-director): PRIVATE bot')
        for sid, parent, cwd, profile, hidden, archived in [
            ('child', role, base.parent.parent, role, 0, 0), ('foreign', None, base, role, 0, 0),
            ('other', None, base.parent.parent, 'gaffer', 0, 0), ('hidden', None, base.parent.parent, role, 1, 0),
            ('archived', None, base.parent.parent, role, 0, 1)]:
            db.execute("INSERT INTO sessions VALUES(?,?,'desktop','desktop',NULL,?,?,?,?,1)",
                (sid, parent, str(cwd), profile, hidden, archived))
            msg('user', 'PRIVATE other', sid=sid)
    elif role == 'film-director':
        msg('user', '请派工')
        for n in range(4):
            call_id = 'call' + str(n)
            did = 'abcd'[n] * 64
            ack = dict(to='@gaffer', status='queued', delivery_id=did, process_id='proc_'+str(n))
            if n == 2: del ack['process_id']
            if n == 3: ack = dict(status='queued', process_id='proc_3', fan_out=[ack])
            if n != 2:
                fn = dict(name='message_agent', arguments=json.dumps(dict(target='@gaffer', message='安排走位' + '。'*200)))
                msg('assistant', 'PRIVATE intermediate', calls=json.dumps([dict(id=call_id, function=fn)]), finish='tool_calls')
            msg('tool', json.dumps(ack), tool='message_agent', call_id=call_id)
            if n == 2: continue
            name = ['dm_delivery.py --run-delivery', 'bot_mode_dm.py --run-delivery', '', 'dm_delivery.py --fan-out'][n]
            text = [json.dumps(dict(status='queued', delivery_id=did)), '缺少参考图 token=PRIVATE', '',
                    json.dumps(dict(replies=[dict(to='@gaffer', delivery_id='f'*64, status='settled', reply='PRIVATE other'),
                                              dict(to='@gaffer', delivery_id=did, status='settled', reply='补拍反打。')]))][n]
            msg('user', f'[IMPORTANT: Background process proc_{n} completed (exit code {0 if not n else 1}).\nCommand: python {name}\nOutput:\n{text}]',
                kind='process_complete')
    else:
        folder = home/'runtime/bot_live_delivery'
        folder.mkdir(parents=True)
        ticket = dict(author=dict(id='bot:film-director'), profile_home=str(home), delivery_id='c'*64, status='settled',
            session_id=role, message='Message from 🤖 Director (@film-director): 看布景', reply='已看'+'。'*400, completed_at=35*10**9)
        (folder/('c'*64+'.json')).write_text(json.dumps(ticket))
        ticket.update(author=dict(id='bot:other'), delivery_id='a'*64, reply='PRIVATE other delivery')
        (folder/('a'*64+'.json')).write_text(json.dumps(ticket))
    db.commit()
    db.close()
`;

function publicWork(projectId = 'p', resetAt = 0) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'bot-work-'));
  try {
    const home = path.join(dir, '.oxlyc', 'hermes-bots-native');
    const result = spawnSync(python, ['-c', workFixture + '\n' + DESKTOP_BOT_SNAPSHOT, home, String(resetAt), projectId],
      { encoding: 'utf8', windowsHide: true, timeout: 15_000 });
    expect(result.status, result.stderr).toBe(0);
    const snapshot = JSON.parse(result.stdout);
    expect(snapshot.errors).toEqual([]);
    expect(result.stdout).not.toContain('PRIVATE');
    return projectBackgroundWork(snapshot, projectId, home);
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
}

it.skipIf(!fs.existsSync(python))('pairs the latest visible direct turn and only its public final answer', () => {
  const rows = publicWork().filter(row => row.work?.source === 'chat');
  expect(rows).toHaveLength(2);
  expect(rows.find(row => row.profile === 'cinematographer')).toMatchObject({
    busy: false, background: true, phase: 'done', outcome: 'responded', updatedAt: 13000,
    work: { sessionId: 'cinematographer', request: '第 7 镜？', startedAt: 10000, reply: '采用 35mm。' },
  });
  expect(rows.find(row => row.profile === 'film-director')).toMatchObject({
    busy: false, phase: 'idle', outcome: 'none', work: { request: '请派工' },
  });
});

it.skipIf(!fs.existsSync(python))('quotes dispatch arguments, bound delivery tickets and per-recipient outcomes without CLI logs', () => {
  const items = publicWork().filter(row => row.work?.source === 'dispatch');
  expect(items).toHaveLength(4);
  const row = (id: string) => items.find(entry => entry.sessionId === 'delivery:' + id.repeat(64));
  expect(row('a')).toMatchObject({ busy: true, work: { state: 'queued', requestTruncated: true,
    sender: 'film-director', senderSessionId: 'film-director', request: '安排走位' + '。'.repeat(175) + '…' } });
  expect(row('a')?.work?.reply).toBeUndefined();
  expect(row('b')).toMatchObject({ outcome: 'error', work: { error: '缺少参考图 [redacted]' } });
  expect(row('c')).toMatchObject({ outcome: 'responded', updatedAt: 35000,
    work: { request: '看布景', sessionId: 'gaffer', replyTruncated: true, reply: '已看' + '。'.repeat(317) + '…' } });
  expect(row('d')).toMatchObject({ outcome: 'responded', work: { reply: '补拍反打。' } });
});

it.skipIf(!fs.existsSync(python))('does not disclose excerpts from another project or records preceding a reset', () => {
  expect(publicWork('different').some(row => row.work)).toBe(false);
  expect(publicWork('p', 50000)).toEqual([]);
});
