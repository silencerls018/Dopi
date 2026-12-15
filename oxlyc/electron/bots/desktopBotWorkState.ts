import fs from 'node:fs';
import path from 'node:path';

import type { DesktopBotWorkDetail } from '../shared/agentWork';
export type { DesktopBotWorkDetail } from '../shared/agentWork';

// Native Desktop RPC turns outlive prompt.submit. Keep their ownership until a terminal event/snapshot.
export type DesktopBotSessionWork = {
  projectId: string; profile: string; sessionId: string; home?: string; busy: boolean;
  phase: 'idle' | 'running' | 'thinking' | 'tool' | 'waiting' | 'blocked' | 'done' | 'error';
  outcome: 'none' | 'responded' | 'error' | 'stopped'; updatedAt: number; summary: string;
  background?: boolean; label?: string; work?: DesktopBotWorkDetail;
};
const sessions = new Map<string, DesktopBotSessionWork>();
const sessionRevisions = new Map<string, number>();
const homes = new Map<string, string>();
let revision = 0;
const pending = new Map<string, number>();
const groups = new Map<string, { senderId: number; projectId: string; running: boolean }>();
const normalizedHome = (home = '') => process.platform === 'win32' ? path.resolve(home || '.').toLowerCase() : path.resolve(home || '.');
const keyOf = (profile: string, sessionId: string, home?: string) => JSON.stringify([home ? normalizedHome(home) : '', profile, sessionId]);

export function registerDesktopBotHome(projectId: string, home: string): void { homes.set(normalizedHome(home), projectId); }
export function getDesktopBotWorkRevision(): number { return revision; }
export function clearProjectDesktopBotWork(projectId: string): void {
  for (const [key, session] of sessions) if (session.projectId === projectId) {
    sessions.delete(key); sessionRevisions.delete(key);
  }
  for (const [key, group] of groups) if (group.projectId === projectId) groups.delete(key);
  revision += 1;
}
export function listDesktopBotSessionWork(projectId?: string): DesktopBotSessionWork[] {
  return [...sessions.values()].filter(s => !projectId || s.projectId === projectId).map(s => ({ ...s }));
}

export function trackDesktopBotSession(projectId: string, profile: string, sessionId: string, busy: boolean, home?: string, snapshotRevision?: number): void {
  if (!sessionId) return;
  const key = keyOf(profile, sessionId, home);
  if (snapshotRevision !== undefined && (sessionRevisions.get(key) ?? 0) > snapshotRevision) return;
  const previous = sessions.get(key);
  // Interrupt acknowledges user intent before the native worker finishes.
  // Even a later resume can still report running during that wind-down; only
  // an explicit submit or a new native message.start begins another turn.
  if (snapshotRevision !== undefined && previous?.outcome === 'stopped') return;
  if (previous?.projectId === projectId && previous.busy === busy) return;
  sessions.set(key, { projectId, profile, sessionId, home, busy,
    phase: busy ? 'running' : 'idle', outcome: 'none', updatedAt: Date.now(), summary: busy ? 'BOT 正在工作' : '' });
  revision += 1;
  sessionRevisions.set(key, revision);
}

export function observeDesktopBotEvent(profile: string, event: { type: string; session_id?: string; payload?: unknown }, home?: string): void {
  if (!event.session_id) return;
  const key = keyOf(profile, event.session_id, home);
  let session = sessions.get(key);
  const projectId = home ? homes.get(normalizedHome(home)) : undefined;
  // Native peer/room turns need not have been explicitly opened in this UI.
  // Only the trusted runtime home supplies their project ownership.
  if (!session && projectId && ['message.start', 'session.info', 'reasoning.delta', 'message.delta', 'tool.start', 'server.request'].includes(event.type)) {
    trackDesktopBotSession(projectId, profile, event.session_id, false, home);
    session = sessions.get(key);
  }
  if (!session) return;
  if (session.outcome === 'stopped' && ['reasoning.delta', 'message.delta', 'tool.start', 'tool.complete', 'server.request', 'request.cancel'].includes(event.type)) return;
  const payload = event.payload && typeof event.payload === 'object' ? event.payload as Record<string, unknown> : {};
  const before = JSON.stringify(session);
  if (event.type === 'message.start') Object.assign(session, { busy: true, phase: 'running', outcome: 'none', summary: 'BOT 正在工作' });
  else if (event.type === 'reasoning.delta') Object.assign(session, { busy: true, phase: 'thinking', summary: 'BOT 正在思考' });
  else if (event.type === 'message.delta') Object.assign(session, { busy: true, phase: 'running', summary: 'BOT 正在回复' });
  else if (event.type === 'tool.start' || event.type === 'tool.complete') {
    const name = String(payload.name || payload.tool_name || '工具').slice(0, 100);
    Object.assign(session, { busy: true, phase: event.type === 'tool.start' ? 'tool' : 'thinking', summary: `${event.type === 'tool.start' ? 'BOT 正在执行' : 'BOT 已执行'}：${name}` });
  } else if (event.type === 'server.request' && ['clarify', 'approval', 'sudo', 'secret'].includes(String(payload.method))) {
    Object.assign(session, { busy: true, phase: 'waiting', summary: 'BOT 等待你的输入或确认' });
  } else if (event.type === 'request.cancel') {
    if (session.busy) Object.assign(session, { phase: 'running', summary: 'BOT 继续工作' });
  } else if (event.type === 'message.complete') {
    const failed = session.outcome !== 'stopped' && Boolean(payload.error || payload.status === 'error');
    Object.assign(session, { busy: false, phase: failed ? 'error' : 'done',
      outcome: session.outcome === 'stopped' ? 'stopped' : failed ? 'error' : 'responded',
      summary: session.outcome === 'stopped' ? 'BOT 已停止' : failed ? 'BOT 回复失败，请查看聊天中的错误' : 'BOT 已完成回复' });
  } else if (event.type === 'error') Object.assign(session, { busy: false, phase: 'error', outcome: 'error', summary: 'BOT 运行失败，请查看聊天中的错误' });
  else if (event.type === 'session.info' && typeof payload.running === 'boolean') {
    if (payload.running && !session.busy && session.outcome !== 'stopped') Object.assign(session, { busy: true, phase: 'running', outcome: 'none', summary: 'BOT 正在工作' });
    if (!payload.running && session.busy) Object.assign(session, { busy: false, phase: 'done', outcome: 'responded', summary: 'BOT 已完成回复' });
  }
  if (JSON.stringify(session) !== before) { session.updatedAt = Date.now(); revision += 1; sessionRevisions.set(key, revision); }
}

/** Uses the owning native backend; never interrupts another project's same-named role. */
export function markDesktopBotSessionStopped(projectId: string, profile: string, sessionId: string, home?: string): void {
  const key = keyOf(profile, sessionId, home);
  const session = sessions.get(key);
  if (!session || session.projectId !== projectId) return;
  Object.assign(session, { busy: false, phase: 'done', outcome: 'stopped', summary: 'BOT 已停止', updatedAt: Date.now() });
  revision += 1;
  sessionRevisions.set(key, revision);
}

export async function stopDesktopBotWork(projectId: string, profile: string,
  interrupt: (home: string, profile: string, sessionId: string) => Promise<unknown>): Promise<number> {
  const targets = listDesktopBotSessionWork(projectId).filter(s => s.profile === profile && s.busy && s.home);
  let stopped = 0;
  for (const target of targets) {
    await interrupt(target.home!, target.profile, target.sessionId);
    markDesktopBotSessionStopped(projectId, target.profile, target.sessionId, target.home);
    stopped += 1;
  }
  return stopped;
}

export function beginDesktopBotMutation(projectId: string): () => void {
  pending.set(projectId, (pending.get(projectId) ?? 0) + 1);
  return () => {
    const count = (pending.get(projectId) ?? 1) - 1;
    if (count > 0) pending.set(projectId, count); else pending.delete(projectId);
  };
}

export function hasProjectDesktopBotWork(projectId: string): boolean {
  return (pending.get(projectId) ?? 0) > 0 || [...sessions.values()].some((session) => session.projectId === projectId && session.busy)
    || [...groups.values()].some((group) => group.projectId === projectId && group.running);
}

/** Native DMs can outlive the director's reply. Check native checkpoints only
 * before destructive project resets; this does not control creative work. */
export function hasNativeProjectBotWork(directory: string, includeLeases = false): boolean {
  const home = path.join(directory, '.oxlyc', 'hermes-bots-native');
  const profiles = path.join(home, 'profiles');
  const homes = [home, ...(fs.existsSync(profiles) ? fs.readdirSync(profiles).map(name => path.join(profiles, name)) : [])];
  for (const profile of homes) {
    // After owned servers have closed, a live lease belongs to a detached worker.
    const leases = path.join(profile, 'runtime', 'active_sessions.json');
    if (includeLeases && fs.existsSync(leases)) {
      try {
        // Hermes reads both the original list and the current { entries } format using utf-8-sig.
        const data = JSON.parse(fs.readFileSync(leases, 'utf8').replace(/^\uFEFF/, ''));
        const entries = Array.isArray(data) ? data : data?.entries;
        if (!Array.isArray(entries)) return true;
        for (const row of entries) if (Number.isSafeInteger(row.pid) && row.pid > 0) {
          try { process.kill(row.pid!, 0); return true; }
          catch (error) { if ((error as NodeJS.ErrnoException).code !== 'ESRCH') return true; }
        }
      } catch { return true; }
    }
    const checkpoint = path.join(profile, 'processes.json');
    if (!fs.existsSync(checkpoint)) continue;
    try {
      const rows = JSON.parse(fs.readFileSync(checkpoint, 'utf8').replace(/^\uFEFF/, '')) as Array<{ pid?: number; pid_scope?: string }>;
      if (!Array.isArray(rows)) return true;
      if (rows.some(row => {
        if (!Number.isSafeInteger(row.pid) || row.pid! <= 0) return false;
        // Older checkpoints omit pid_scope. Hermes recovers them as host PIDs.
        if (row.pid_scope !== undefined && row.pid_scope !== 'host') return true;
        try { process.kill(row.pid!, 0); return true; }
        catch (error) { return (error as NodeJS.ErrnoException).code !== 'ESRCH'; }
      })) return true;
    } catch { return true; }
  }
  return false;
}

export function trackDesktopBotGroups(senderId: number, projectId: string, running: boolean): void {
  const key = JSON.stringify([senderId, projectId]);
  if (running) groups.set(key, { senderId, projectId, running }); else groups.delete(key);
}
export function forgetDesktopBotGroups(senderId: number): void {
  for (const [key, group] of groups) if (group.senderId === senderId) groups.delete(key);
}
export function resetDesktopBotWorkStateForTests(): void { sessions.clear(); sessionRevisions.clear(); homes.clear(); pending.clear(); groups.clear(); revision = 0; }
