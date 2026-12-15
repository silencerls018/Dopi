import { uiText } from '../i18n/uiText'
import fs from 'node:fs';
import path from 'node:path';
import { projectDirById } from '../projects/repository';
import { resolveManagedHermesLaunch } from '../ai/hermes/runtimeManager';
import { runStatusProcess } from '../kanban/statusProcess';
import { DESKTOP_BOT_SNAPSHOT } from './desktopBotSnapshot';
import type { DesktopBotSessionWork, DesktopBotWorkDetail } from './desktopBotWorkState';
import type { AgentTokenUsage } from '../kanban/agentWorkStatus';
import { summarizeDesktopBotUsage, type DesktopBotUsage } from './desktopBotUsage';

export type BackgroundItem = { sender: string; senderSession: string; profile: string; sessionId: string;
  deliveryId: string; processId: string; state: string; updatedAt: number; work?: DesktopBotWorkDetail };
type Chat = { profile: string; updatedAt: number; work: DesktopBotWorkDetail };
type Snapshot = { items: BackgroundItem[]; chats?: Chat[]; errors: string[]; usage?: Record<string, AgentTokenUsage> };
type DesktopBotStatus = { sessions: DesktopBotSessionWork[]; usage?: DesktopBotUsage };
const cache = new Map<string, { at: number; projectId: string; resetAt: number; result: Snapshot }>();
const pending = new Map<string, Promise<DesktopBotStatus>>();
export async function clearProjectBackgroundBotWork(projectId: string): Promise<void> {
  await pending.get(projectId)?.catch(() => undefined);
  const dir = projectDirById(projectId);
  if (dir) cache.delete(path.join(dir, '.oxlyc', 'hermes-bots-native'));
}
const titles: Record<string, string> = { gaffer: '表演指导', 'production-designer': '美术', cinematographer: '摄影指导', 'film-director': '导演' };
const labels: Record<string, string> = { queued: '排队中', running: '执行中', model: '等待模型响应', tool: '执行工具',
  retrying: '超时重试中', responded: '已回复', error: '执行失败', stopped: '已停止', unknown: '状态待核实' };
const terminal = new Set(['responded', 'error', 'stopped']);

export function projectBackgroundWork(snapshot: Snapshot, projectId: string, home: string): DesktopBotSessionWork[] {
  const rows: DesktopBotSessionWork[] = snapshot.items.map(item => {
    const state = snapshot.errors.includes(item.profile) && !terminal.has(item.state) ? 'unknown' : item.state;
    return { projectId, home, profile: item.profile, sessionId: `delivery:${item.deliveryId}`, busy: !terminal.has(state) && state !== 'unknown',
      phase: state === 'unknown' ? 'blocked' : state === 'error' ? 'error' : terminal.has(state) ? 'done' : state === 'tool' ? 'tool' : 'waiting',
      outcome: state === 'responded' ? 'responded' : state === 'error' ? 'error' : state === 'stopped' ? 'stopped' : 'none',
      updatedAt: item.updatedAt, work: item.work && { ...item.work, state },
      summary: state === 'unknown' ? '尚未找到可核实的派工回执' : item.work?.error || '',
      label: labels[state] || labels.unknown, background: true };
  });
  for (const { profile, updatedAt, work } of snapshot.chats || []) {
    rows.push({ projectId, home, profile, sessionId: `chat:${work.sessionId}`, busy: false, background: true,
      phase: work.reply ? 'done' : 'idle', outcome: work.reply ? 'responded' : 'none',
      updatedAt, work: { ...work, state: work.reply ? 'responded' : 'idle' }, summary: '' });
  }
  const waiting = new Map<string, BackgroundItem[]>();
  for (const item of snapshot.items.filter(row => !terminal.has(row.state))) {
    const list = waiting.get(item.sender) || []; list.push(item); waiting.set(item.sender, list);
  }
  for (const [sender, list] of waiting) {
    const known = list.filter(item => item.state !== 'unknown' && !snapshot.errors.includes(item.profile));
    const unknownCount = list.length - known.length;
    rows.push({ projectId, home, profile: sender, sessionId: `outbound:${sender}`, busy: known.length > 0,
      phase: known.length ? 'waiting' : 'blocked', outcome: 'none', updatedAt: Math.max(...list.map(item => item.updatedAt)), background: true,
      label: known.length ? uiText('waitingForACrewReply') : uiText('dispatchStatusNeedsVerification'),
      summary: [known.length ? `已派工，等待${[...new Set(known.map(item => titles[item.profile] || item.profile))].join('、')}回复（${known.length}项）` : '',
        unknownCount ? `${unknownCount}项派工状态待核实，不能据此判定仍在执行或已完成` : ''].filter(Boolean).join('；') });
  }
  for (const profile of snapshot.errors) if (!rows.some(row => row.profile === profile)) rows.push({ projectId, home, profile,
    sessionId: `unavailable:${profile}`, busy: false, phase: 'blocked', outcome: 'none', updatedAt: 0,
    background: true, label: uiText('statusNeedsVerification'), summary: '后台状态暂时无法读取，不能据此判定空闲或完成' });
  return rows;
}

/** Batch read only; no prompt submissions, session resumes, or owner acquisition. */
export function readDesktopBotStatus(projectId: string, resetAt = 0): Promise<DesktopBotStatus> {
  const inFlight = pending.get(projectId); if (inFlight) return inFlight;
  const work = (async () => {
    const dir = projectDirById(projectId);
    if (!dir) return { sessions: [] };
    const home = path.join(dir, '.oxlyc', 'hermes-bots-native');
    if (!fs.existsSync(path.join(home, 'profiles'))) return { sessions: [] };
    const project = (snapshot: Snapshot): DesktopBotStatus => ({ sessions: projectBackgroundWork(snapshot, projectId, home),
      usage: snapshot.usage ? summarizeDesktopBotUsage(snapshot.usage) : undefined });
    const cached = cache.get(home);
    const prior = cached?.projectId === projectId && cached.resetAt === resetAt ? cached : undefined;
    if (prior && Date.now() - prior.at < 8000) return project(prior.result);
    let snapshot: Snapshot;
    try {
      const launch = resolveManagedHermesLaunch();
      if (!launch) throw new Error('Runtime unavailable');
      const result = await runStatusProcess(launch.command, ['-c', DESKTOP_BOT_SNAPSHOT, home, String(resetAt), projectId], {
        cwd: launch.cwd, env: { ...process.env, PYTHONIOENCODING: 'utf-8' }, timeoutMs: 6000,
      });
      if (result.code !== 0) throw new Error('Snapshot unavailable');
      snapshot = JSON.parse(result.stdout) as Snapshot;
      if (!Array.isArray(snapshot.items) || !Array.isArray(snapshot.errors)) throw new Error('Invalid snapshot');
    } catch {
      let profiles: string[] = [];
      try { profiles = fs.readdirSync(path.join(home, 'profiles'), { withFileTypes: true }).filter(item => item.isDirectory()).map(item => item.name); } catch { /* Project may have been closed/deleted during the read. */ }
      snapshot = { items: (prior?.result.items || []).map(item => terminal.has(item.state) ? item : { ...item, state: 'unknown' }), errors: profiles,
        usage: Object.fromEntries(profiles.map(profile => [profile, { available: false, inputTokens: 0, outputTokens: 0, totalTokens: 0 }])) };
    }
    cache.set(home, { at: Date.now(), projectId, resetAt, result: snapshot });
    return project(snapshot);
  })();
  pending.set(projectId, work);
  void work.finally(() => pending.delete(projectId)).catch(() => {});
  return work;
}
