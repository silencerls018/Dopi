import type { AgentWorkStatus, AgentWorkEvent, AgentBotWork } from '../kanban/agentWorkStatus';
import { listDesktopBotSessionWork, type DesktopBotSessionWork } from './desktopBotWorkState';

const titles: Record<string, string> = {
  'film-director': '导演', cinematographer: '摄影指导', gaffer: '表演指导',
  'production-designer': '美术', screenwriter: '编剧', 'storyboard-artist': '分镜师',
  'oxlyc-bot-jubao': '剧宝', 'oxlyc-bot-jingzai': '镜仔',
};

function emptyRole(profile: string): AgentWorkStatus {
  return { assignee: profile, displayName: titles[profile] || profile, status: 'idle',
    counts: { running: 0, blocked: 0, pending: 0, done: 0 }, tasks: [] };
}

// Keep the task and its own receipt together. A director needs to see outgoing
// assignments as well, even when another session owns the role's stop button.
function projectWork(sessions: DesktopBotSessionWork[], projectId: string) {
  const byRole = new Map<string, Map<string, AgentBotWork>>();
  for (const row of sessions) {
    const work = row.work;
    if (!work || row.projectId !== projectId || !projectId) continue;
    const id = JSON.stringify([row.profile, row.sessionId, work.startedAt]);
    const entry: AgentBotWork = { ...work, id, profile: row.profile, busy: row.busy,
      phase: row.phase, outcome: row.outcome, updatedAt: row.updatedAt, label: row.label };
    for (const role of [row.profile, work.source === 'dispatch' && work.sender]) {
      if (!role) continue;
      const records = byRole.get(role) ?? new Map<string, AgentBotWork>();
      if ((records.get(id)?.updatedAt ?? -1) < row.updatedAt) records.set(id, entry);
      byRole.set(role, records);
    }
  }
  return byRole;
}

/** Live BOT turns are a separate source, never fabricated Kanban tasks/counts.
 * Current-project work wins; other projects' completed chat history stays hidden. */
export function mergeDesktopBotBannerStatus(agents: AgentWorkStatus[], projectId: string,
  sessions: DesktopBotSessionWork[] = listDesktopBotSessionWork()): AgentWorkStatus[] {
  const result = agents.map(agent => ({ ...agent }));
  const byProfile = new Map<string, DesktopBotSessionWork[]>();
  for (const session of sessions) {
    if (!session.busy && session.projectId !== projectId) continue;
    const list = byProfile.get(session.profile) ?? [];
    list.push(session); byProfile.set(session.profile, list);
  }
  for (const [profile, list] of byProfile) {
    const ranked = list.sort((a, b) => Number(b.busy && b.projectId === projectId) - Number(a.busy && a.projectId === projectId)
      || Number(b.busy) - Number(a.busy) || Number(b.busy && !b.background) - Number(a.busy && !a.background) || b.updatedAt - a.updatedAt);
    const session = ranked[0];
    let agent = result.find(a => a.assignee === profile);
    // Preserve an active current-project board/foreground turn, and board outcomes
    // when an idle chat has no newer substantive outcome.
    if (agent?.status === 'working' && (!session.busy || agent.projectScope !== 'other')) continue;
    if (agent?.status === 'blocked' && !session.busy) continue;
    const unknown = session.background && session.phase === 'blocked';
    if (!session.busy && ((!unknown && session.outcome === 'none') || (agent?.diagnostic?.latestActivityAt ?? 0) > session.updatedAt)) continue;
    if (!agent) {
      agent = emptyRole(profile);
      result.push(agent);
    }
    Object.assign(agent, {
      status: session.busy ? 'working' : unknown || session.outcome === 'error' ? 'blocked' : 'idle',
      workSource: 'bot',
      botLabel: session.projectId === projectId ? session.label : undefined,
      botCanStop: session.projectId === projectId && !session.background && !list.some(row => row.background && row.busy),
      connectivity: 'online', activity: 'idle', outcome: session.outcome,
      activeProjectId: session.projectId, projectScope: session.projectId === projectId ? 'current' : 'other',
      diagnostic: { ...agent.diagnostic, phase: session.phase, latestActivity: session.projectId === projectId ? session.summary : undefined, latestActivityAt: session.updatedAt,
        events: [...(agent.diagnostic?.events ?? []), ...(session.summary && session.projectId === projectId ? [{
          id: `bot:${session.projectId}:${profile}:${session.sessionId}:${session.updatedAt}`,
          at: session.updatedAt, kind: (session.outcome === 'error' ? 'error' : session.phase === 'thinking' ? 'thinking'
            : session.phase === 'tool' ? 'tool' : session.outcome === 'responded' ? 'reply' : 'activity') as AgentWorkEvent['kind'], summary: session.summary,
        }] : []), ...list.filter(row => row !== session && row.projectId === projectId && row.summary && row.background && (row.busy || row.phase === 'blocked')).map(row => ({
          id: `bot:${row.projectId}:${profile}:${row.sessionId}`, at: row.updatedAt, kind: 'activity' as const, summary: row.summary,
        }))] },
    } satisfies Partial<AgentWorkStatus>);
  }
  for (const [profile, records] of projectWork(sessions, projectId)) {
    let agent = result.find(a => a.assignee === profile);
    if (!agent) { agent = emptyRole(profile); result.push(agent); }
    const recent = [...records.values()].sort((a, b) => b.updatedAt - a.updatedAt);
    let history = 0;
    agent.botWork = recent.filter(row => row.busy || row.phase === 'blocked' || history++ < 5);
  }
  return result;
}
