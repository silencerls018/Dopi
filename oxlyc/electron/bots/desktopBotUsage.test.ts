import { expect, it } from 'vitest';
import { summarizeDesktopBotUsage, withDesktopBotUsage } from './desktopBotUsage';
import type { AgentWorkStatus } from '../kanban/agentWorkStatus';

it('sums each native role once and does not turn missing accounting into a known zero', () => {
  const director = { available: true, inputTokens: 1200, outputTokens: 300, totalTokens: 1500 };
  const peer = { available: true, inputTokens: 700, outputTokens: 100, totalTokens: 800 };
  expect(summarizeDesktopBotUsage({ 'film-director': director, gaffer: peer })).toMatchObject({ available: true, totalTokens: 2300 });
  expect(summarizeDesktopBotUsage({ director, peer: { ...peer, available: false } }).available).toBe(false);
  expect(summarizeDesktopBotUsage({}).available).toBe(false);
});

it('keeps selected-project accounting distinct from another project work status and legacy runs', () => {
  const agents: AgentWorkStatus[] = [{ assignee: 'film-director', displayName: '导演', status: 'working', projectScope: 'other', activeProjectId: 'b',
    counts: { running: 1, blocked: 0, pending: 0, done: 0 }, tasks: [], usage: { inputTokens: 9, outputTokens: 1, totalTokens: 10 } }];
  const usage = summarizeDesktopBotUsage({ 'film-director': { available: true, inputTokens: 1200, outputTokens: 300, totalTokens: 1500 },
    gaffer: { available: true, inputTokens: 700, outputTokens: 100, totalTokens: 800 } });
  const result = withDesktopBotUsage(agents, usage);
  expect(result[0]).toMatchObject({ status: 'working', activeProjectId: 'b', usage: { totalTokens: 1500 } });
  expect(result[1]).toMatchObject({ assignee: 'gaffer', status: 'idle', usage: { totalTokens: 800 }, tasks: [] });
  expect(agents[0].usage?.totalTokens).toBe(10);
  expect(withDesktopBotUsage([], summarizeDesktopBotUsage({}))).toEqual([]);
});
