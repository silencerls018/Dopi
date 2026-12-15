import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import { beforeEach, expect, it, vi } from 'vitest';
import { getDesktopBotWorkRevision, hasNativeProjectBotWork, hasProjectDesktopBotWork, listDesktopBotSessionWork, markDesktopBotSessionStopped, observeDesktopBotEvent,
  registerDesktopBotHome, resetDesktopBotWorkStateForTests, stopDesktopBotWork, trackDesktopBotSession } from './desktopBotWorkState';
import { mergeDesktopBotBannerStatus } from './desktopBotBannerStatus';
import type { AgentWorkStatus } from '../kanban/agentWorkStatus';

beforeEach(resetDesktopBotWorkStateForTests);

it('recognizes idle and live legacy Hermes lease and process records', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'bot-activity-'));
  const profile = path.join(dir, '.oxlyc/hermes-bots-native/profiles/gaffer');
  const leases = path.join(profile, 'runtime/active_sessions.json');
  const checkpoint = path.join(profile, 'processes.json');
  fs.mkdirSync(path.dirname(leases), { recursive: true });
  try {
    fs.writeFileSync(leases, '\uFEFF[]');
    expect(hasNativeProjectBotWork(dir, true)).toBe(false);
    fs.writeFileSync(leases, JSON.stringify([{ pid: process.pid }]));
    expect(hasNativeProjectBotWork(dir, true)).toBe(true);
    fs.writeFileSync(leases, '\uFEFF{"entries":[]}');
    fs.writeFileSync(checkpoint, '\uFEFF' + JSON.stringify([{ pid: process.pid }]));
    expect(hasNativeProjectBotWork(dir, true)).toBe(true);
    const kill = vi.spyOn(process, 'kill').mockImplementation(() => { throw Object.assign(new Error('already exited'), { code: 'ESRCH' }); });
    try { expect(hasNativeProjectBotWork(dir, true)).toBe(false); }
    finally { kill.mockRestore(); }
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
});
const homeA = 'C:/isolated/a/native', homeB = 'C:/isolated/b/native';
const event = (type: string, payload: Record<string, unknown> = {}, home = homeA) => observeDesktopBotEvent('film-director', { type, session_id: 'same-id', payload }, home);
const banner = (project = 'a', base: AgentWorkStatus[] = []) => mergeDesktopBotBannerStatus(base, project);

it('projects the native turn lifecycle without creating Kanban tasks', () => {
  registerDesktopBotHome('a', homeA);
  event('message.start');
  expect(hasProjectDesktopBotWork('a')).toBe(true);
  expect(banner()[0]).toMatchObject({ status: 'working', activeProjectId: 'a', counts: { running: 0 }, tasks: [], diagnostic: { phase: 'running' } });
  event('reasoning.delta', { text: 'private reasoning must not be copied' });
  expect(banner()[0].diagnostic).toMatchObject({ phase: 'thinking', latestActivity: 'BOT 正在思考' });
  const revision = getDesktopBotWorkRevision();
  event('reasoning.delta', { text: 'another token' });
  expect(getDesktopBotWorkRevision()).toBe(revision);
  event('tool.start', { name: 'read_file' });
  expect(banner()[0].diagnostic).toMatchObject({ phase: 'tool', latestActivity: 'BOT 正在执行：read_file' });
  event('server.request', { method: 'clarify' });
  expect(banner()[0].diagnostic?.phase).toBe('waiting');
  event('message.complete');
  expect(hasProjectDesktopBotWork('a')).toBe(false);
  expect(banner()[0]).toMatchObject({ status: 'idle', outcome: 'responded', diagnostic: { phase: 'done' } });
});

it('separates identical native session IDs in different project homes', () => {
  registerDesktopBotHome('a', homeA); registerDesktopBotHome('b', homeB);
  event('message.start'); event('message.start', {}, homeB); event('message.complete');
  expect(hasProjectDesktopBotWork('a')).toBe(false);
  expect(hasProjectDesktopBotWork('b')).toBe(true);
  expect(banner()[0]).toMatchObject({ status: 'working', activeProjectId: 'b', projectScope: 'other' });
  event('message.complete', {}, homeB);
  expect(banner('a')[0].activeProjectId).toBe('a');
  expect(banner('unrelated')).toEqual([]);
});

it('does not attribute an unknown or global runtime event to a project', () => {
  registerDesktopBotHome('a', homeA);
  event('message.start', {}, 'C:/unrelated/native');
  observeDesktopBotEvent('film-director', { type: 'message.start', session_id: 'same-id' });
  expect(listDesktopBotSessionWork()).toEqual([]);
});

it('restores busy sessions from snapshots and exposes terminal errors', () => {
  trackDesktopBotSession('a', 'film-director', 'same-id', true, homeA);
  event('session.info', { running: false });
  expect(banner()[0].outcome).toBe('responded');
  trackDesktopBotSession('a', 'film-director', 'same-id', true, homeA);
  event('error', { message: 'credential-like payload is not copied to banner' });
  expect(banner()[0]).toMatchObject({ status: 'blocked', outcome: 'error', diagnostic: { phase: 'error' } });
  expect(banner()[0].diagnostic?.latestActivity).not.toContain('credential');
});
it('does not let an older idle snapshot erase a newer native work event', () => {
  trackDesktopBotSession('a', 'film-director', 'same-id', false, homeA);
  const snapshotRevision = getDesktopBotWorkRevision();
  event('message.start');
  trackDesktopBotSession('a', 'film-director', 'same-id', false, homeA, snapshotRevision);
  expect(hasProjectDesktopBotWork('a')).toBe(true);
});

it('updates BOT status using the unchanged cached board snapshot, preserving real board counts', () => {
  const board: AgentWorkStatus[] = [{ assignee: 'film-director', displayName: '导演', status: 'idle',
    connectivity: 'offline', counts: { running: 0, pending: 0, blocked: 0, done: 2 }, tasks: [] }];
  registerDesktopBotHome('a', homeA); event('message.start');
  expect(banner('a', board)[0]).toMatchObject({ status: 'working', connectivity: 'online', counts: { done: 2 } });
  event('message.complete');
  expect(banner('a', board)[0]).toMatchObject({ status: 'idle', outcome: 'responded' });
  expect(board[0]).toMatchObject({ status: 'idle', connectivity: 'offline' });
  board[0].status = 'working'; board[0].projectScope = 'current';
  expect(banner('a', board)[0].status).toBe('working');
});
it('identifies current BOT work separately from another project board task for the stop route', () => {
  registerDesktopBotHome('a', homeA); event('message.start');
  const board: AgentWorkStatus[] = [{ assignee: 'film-director', displayName: '导演', status: 'working', projectScope: 'other',
    activeProjectId: 'b', counts: { running: 1, pending: 0, blocked: 0, done: 0 },
    tasks: [{ id: 'other-board-task', projectId: 'b', status: 'running', title: 'Other work' }] }];
  expect(banner('a', board)[0]).toMatchObject({ workSource: 'bot', activeProjectId: 'a', projectScope: 'current' });
  expect(board[0].activeProjectId).toBe('b');
});

it('stops only the selected project role through the owning native session', async () => {
  registerDesktopBotHome('a', homeA); registerDesktopBotHome('b', homeB);
  event('message.start'); event('message.start', {}, homeB);
  const interrupt = vi.fn(async () => ({}));
  expect(await stopDesktopBotWork('a', 'film-director', interrupt)).toBe(1);
  expect(interrupt).toHaveBeenCalledExactlyOnceWith(homeA, 'film-director', 'same-id');
  expect(hasProjectDesktopBotWork('a')).toBe(false);
  expect(hasProjectDesktopBotWork('b')).toBe(true);
  event('message.complete', { error: 'Operation interrupted', status: 'error' });
  expect(listDesktopBotSessionWork('a')[0].outcome).toBe('stopped');
  expect(listDesktopBotSessionWork('a')[0].phase).toBe('done');
});
it('does not let a stop acknowledgement mark another project or a stale snapshot revive the stopped turn', () => {
  trackDesktopBotSession('a', 'film-director', 'same-id', true, homeA);
  const beforeStop = getDesktopBotWorkRevision();
  markDesktopBotSessionStopped('b', 'film-director', 'same-id', homeA);
  expect(hasProjectDesktopBotWork('a')).toBe(true);
  markDesktopBotSessionStopped('a', 'film-director', 'same-id', homeA);
  trackDesktopBotSession('a', 'film-director', 'same-id', true, homeA, beforeStop);
  trackDesktopBotSession('a', 'film-director', 'same-id', true, homeA, getDesktopBotWorkRevision());
  event('session.info', { running: true });
  event('message.delta', { text: 'late delta during interrupt wind-down' });
  event('tool.complete', { name: 'terminal' });
  expect(hasProjectDesktopBotWork('a')).toBe(false);
  event('message.complete', { error: 'Operation interrupted', status: 'error' });
  expect(listDesktopBotSessionWork('a')[0]).toMatchObject({ busy: false, outcome: 'stopped', phase: 'done' });
  trackDesktopBotSession('a', 'film-director', 'same-id', true, homeA);
  expect(listDesktopBotSessionWork('a')[0]).toMatchObject({ busy: true, outcome: 'none' });
});
