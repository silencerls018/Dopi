import type { AgentTokenUsage, AgentWorkStatus } from '../kanban/agentWorkStatus';
import type { DesktopBotUsage } from '../shared/desktopBotUsage';
export type { DesktopBotUsage } from '../shared/desktopBotUsage';

/** Project-owned native stores, with the same main-session counters and scope as
 * official SessionDB.usage_totals(). These are recorded tokens, not credits. */
export function summarizeDesktopBotUsage(roles: Record<string, AgentTokenUsage>): DesktopBotUsage {
  const values = Object.values(roles);
  return { roles, available: values.length > 0 && values.every(row => row.available !== false),
    inputTokens: values.reduce((n, row) => n + row.inputTokens, 0),
    outputTokens: values.reduce((n, row) => n + row.outputTokens, 0),
    totalTokens: values.reduce((n, row) => n + row.totalTokens, 0) };
}

export function withDesktopBotUsage(agents: AgentWorkStatus[], usage?: DesktopBotUsage): AgentWorkStatus[] {
  if (!usage) return agents;
  const result = agents.map(agent => ({ ...agent }));
  for (const [profile, tokens] of Object.entries(usage.roles)) {
    let agent = result.find(row => row.assignee === profile);
    if (!agent) {
      // No usage for an unopened role does not add noise to the fixed crew roster.
      if (!tokens.totalTokens) continue;
      agent = { assignee: profile, displayName: profile, status: 'idle', counts: { running: 0, blocked: 0, pending: 0, done: 0 }, tasks: [] };
      result.push(agent);
    }
    // The number always belongs to the selected project, even when the status
    // points to a same-named role currently working in another project.
    agent.usage = tokens;
  }
  return result;
}
