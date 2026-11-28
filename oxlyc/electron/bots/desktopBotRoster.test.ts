import path from 'node:path';
import { expect, it, vi } from 'vitest';
import { botChatTitle, projectBotRoster } from './desktopBotRoster';

const project = { id: 'a', dir: path.resolve('project-a') };
function fixture(messages: unknown[] = [{ role: 'assistant', content: 'project A latest' }]) {
  const title = botChatTitle(project.id);
  const rpc = vi.fn(async () => ({ sessions: [{ id: 'root', resolved_id: 'tip', title, message_count: 3 }] }));
  const api = vi.fn(async (_profile: string, request: { path: string }) => request.path.includes('/messages?')
    ? { session_id: 'tip', messages }
    : { id: 'tip', profile: 'bot', cwd: project.dir, last_activity_at: 10 });
  const value = { profiles: [{ name: 'bot', canonical_session: { id: 'global', preview: 'global chat' },
    last_session: { id: 'foreign', preview: 'project B' }, worker_session: { id: 'other-worker', last_active: 1000 } }] };
  return { value, rpc, api };
}
it('uses the current project lineage and newest nonempty human/assistant text', async () => {
  const f = fixture([{ role: 'user', content: 'old' }, { role: 'assistant', content: ' newest\n reply ' },
    { role: 'assistant', content: '  ' }, { role: 'tool', content: 'tool secret' }]);
  const result = await projectBotRoster(f.value, project, 'gateway', f) as typeof f.value;
  expect(result.profiles[0].canonical_session).toMatchObject({ id: 'root', resolved_id: 'tip', preview: 'newest reply', root_title: botChatTitle('a'), last_active: 10 });
  expect(result.profiles[0].last_session).toBeNull();
  expect(result.profiles[0].worker_session).toBeNull();
  expect(f.rpc).toHaveBeenCalledWith('gateway', 'session.list', { profile: 'bot', title: botChatTitle('a') }, 15_000);
  expect(f.api.mock.calls.every(call => call[0] === 'gateway')).toBe(true);
  expect(f.api.mock.calls[1][1].path).toContain('profile=bot&limit=50&order=latest&offset=0');
  expect(f.value.profiles[0].last_session.preview).toBe('project B');
});
it('does not display another project when this project has no named chat', async () => {
  const f = fixture();
  f.rpc.mockResolvedValueOnce({ sessions: [] });
  const result = await projectBotRoster(f.value, project, 'gateway', f) as typeof f.value;
  expect(result.profiles[0].canonical_session).toBeNull();
  expect(result.profiles[0].last_session).toBeNull();
  expect(f.api).not.toHaveBeenCalled();
});
it('requires an exact project title even when an older gateway returns a listing', async () => {
  const f = fixture();
  f.rpc.mockResolvedValueOnce({ sessions: [{ id: 'foreign', resolved_id: 'foreign', title: botChatTitle('b'), message_count: 3 }] });
  const result = await projectBotRoster(f.value, project, 'gateway', f) as typeof f.value;
  expect(result.profiles[0].canonical_session).toBeNull();
  expect(f.api).not.toHaveBeenCalled();
});
it('rejects mismatched profile and persisted workspace rather than publishing a preview', async () => {
  for (const metadata of [{ id: 'tip', profile: 'other', cwd: project.dir }, { id: 'tip', profile: 'bot', cwd: path.resolve('project-b') }]) {
    const f = fixture();
    f.api.mockResolvedValueOnce(metadata as never);
    await expect(projectBotRoster(f.value, project, 'gateway', f)).rejects.toThrow(/归属|工作目录/);
    expect(f.api).toHaveBeenCalledTimes(1);
  }
});
it('pages past a tool-only tail and follows the authoritative compressed tip', async () => {
  const f = fixture();
  f.api.mockResolvedValueOnce({ id: 'tip', profile: 'bot', cwd: project.dir } as never);
  f.api.mockResolvedValueOnce({ session_id: 'new-tip', messages: Array.from({ length: 50 }, () => ({ role: 'tool', content: 'tool' })) } as never);
  f.api.mockResolvedValueOnce({ session_id: 'new-tip', messages: [{ role: 'user', content: 'latest user\n\n--- Attached Context ---\ninternal context' }] } as never);
  const result = await projectBotRoster(f.value, project, 'gateway', f) as typeof f.value;
  expect(result.profiles[0].canonical_session).toMatchObject({ resolved_id: 'new-tip', preview: 'latest user' });
  expect(f.api.mock.calls[2][1].path).toContain('offset=50');
});
it('bounds transcript reads and leaves the preview empty when the tail contains no text', async () => {
  const f = fixture(Array.from({ length: 50 }, () => ({ role: 'tool', content: 'tool' })));
  const result = await projectBotRoster(f.value, project, 'gateway', f) as typeof f.value;
  expect(result.profiles[0].canonical_session.preview).toBe('');
  expect(f.api).toHaveBeenCalledTimes(11);
});
it('surfaces read failures to the query retry UI instead of returning global fallback data', async () => {
  const f = fixture();
  f.api.mockRejectedValueOnce(new Error('read disconnected'));
  await expect(projectBotRoster(f.value, project, 'gateway', f)).rejects.toThrow('read disconnected');
});
