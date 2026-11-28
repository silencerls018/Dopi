import { expect, it, vi } from 'vitest';
import { projectBotAgentReplies, withBotAgentReplies } from './desktopBotReplies';

const notice = (processId: string, output = '请确认资产交付方式。', exit = 0, command = 'python /tools/bot_mode_dm.py --run-delivery query-file') =>
  `[IMPORTANT: Background process ${processId} completed normally (exit code ${exit}).\nCommand: ${command}\nOutput:\n${output}]`;
const message = (id: number, content: string) => ({ row_id: id, role: 'user', display_kind: 'process_complete', text: content });
const receipt = (processId: string, target = 'production-designer') => ({ role: 'tool', tool_name: 'message_agent', content: JSON.stringify({ status: 'queued', process_id: processId, delivery_id: `delivery-${processId}`, to: `@${target}` }) });

it('displays questions and ordinary answers alike using the native dispatch receipt', () => {
  const messages = [message(33, notice('proc_art')), message(37, notice('proc_actor', '工作完成，已提交。'))];
  const original = JSON.stringify(messages);
  const projected = projectBotAgentReplies(messages, [receipt('proc_art'), receipt('proc_actor', 'gaffer')]);
  expect(projected['33'].replies[0]).toMatchObject({ target: 'production-designer', text: '请确认资产交付方式。', failed: false });
  expect(projected['37'].replies[0]).toMatchObject({ target: 'gaffer', text: '工作完成，已提交。' });
  expect(JSON.stringify(messages)).toBe(original);
});

it('does not infer a sender from a command, a mention or another tool output', () => {
  const rows = [message(1, notice('proc_unmatched', '@gaffer 请确认')), { ...message(2, notice('proc_actor')), display_kind: 'hidden' }];
  expect(projectBotAgentReplies(rows, [{ ...receipt('proc_unmatched'), tool_name: 'terminal' }, receipt('proc_actor')])).toEqual({});
});

it('rejects malformed and conflicting receipts and non-durable row identities', () => {
  const rows = [message(1, notice('proc_same')), { ...message(0, notice('proc_actor')), row_id: '2' }];
  expect(projectBotAgentReplies(rows, [receipt('proc_same'), receipt('proc_same', 'gaffer'), receipt('proc_actor'), { ...receipt('proc_same'), content: '{broken' }])).toEqual({});
});

it('keeps an unrelated process log in a mixed completion batch and reports failures as delivery results', () => {
  const row = message(9, `${notice('proc_art', 'Delivery failed.', 1)}\n\n${notice('proc_build', 'build passed', 0, 'node build.mjs')}`);
  expect(projectBotAgentReplies([row], [receipt('proc_art')])['9']).toMatchObject({ retainProcessLog: true, replies: [{ failed: true, text: 'Delivery failed.' }] });
});

it('preserves CRLF reply text and does not silently lose an unparsed batch entry', () => {
  const output = '问题一？\r\n问题二？';
  const row = message(5, `${notice('proc_art', output)}\n\n[IMPORTANT: Background process proc_other unknown format]`);
  expect(projectBotAgentReplies([row], [receipt('proc_art')])['5']).toMatchObject({ retainProcessLog: true, replies: [{ text: output }] });
});

it('does not add history reads to ordinary terminal completions or formal clarify snapshots', async () => {
  const api = vi.fn();
  const snapshot = { messages: [message(1, notice('proc_build', 'pass', 0, 'node build.mjs'))], open_requests: [{ method: 'clarify' }] };
  expect(await withBotAgentReplies(snapshot, 'film-director', 'stored', api)).toBe(snapshot);
  expect(api).not.toHaveBeenCalled();
});

it('reads only the verified owner session and preserves existing approvals', async () => {
  const snapshot = { stored_session_id: 'stored', messages: [message(33, notice('proc_art'))], pending_approval: { id: 'approval' } };
  const api = vi.fn(async () => ({ session_id: 'stored', profile: 'film-director', messages: [receipt('proc_art')] }));
  expect(await withBotAgentReplies(snapshot, 'film-director', 'stored', api)).toMatchObject({ pending_approval: snapshot.pending_approval, oxlyc_agent_replies: { '33': { replies: [{ target: 'production-designer' }] } } });
  expect(api.mock.calls).toHaveLength(1);
  expect(api.mock.calls[0]).toEqual([{ path: '/api/sessions/stored/messages?profile=film-director&limit=500&order=latest&offset=0&inline_images=false', timeoutMs: 15000 }]);
});

it('fails visibly without using history from another session or profile', async () => {
  const snapshot = { stored_session_id: 'stored', messages: [message(33, notice('proc_art'))] };
  for (const page of [{ session_id: 'other', profile: 'film-director' }, { session_id: 'stored', profile: 'gaffer' }]) {
    const result = await withBotAgentReplies(snapshot, 'film-director', 'stored', async () => ({ ...page, messages: [receipt('proc_art')] }));
    expect(result).toHaveProperty('oxlyc_agent_replies.33.replies.0.target', null);
    expect(result).toHaveProperty('oxlyc_agent_replies.33.replies.0.text', '请确认资产交付方式。');
    expect(result.oxlyc_agent_reply_error).toContain('重新读取');
  }
});

it('keeps bot delivery text visible when receipts are missing, without guessing the target', async () => {
  const snapshot = { messages: [message(33, notice('proc_art', '@gaffer 请确认这条消息。'))] };
  const result = await withBotAgentReplies(snapshot, 'film-director', 'stored', async () => ({ session_id: 'stored', messages: [] }));
  expect(result).toHaveProperty('oxlyc_agent_replies.33.replies.0.target', null);
  expect(result).toHaveProperty('oxlyc_agent_replies.33.replies.0.text', '@gaffer 请确认这条消息。');
  expect(result).not.toHaveProperty('oxlyc_agent_reply_error');
});

it('caps history reads and preserves unrelated logs in an unresolved mixed batch', async () => {
  const snapshot = { messages: [message(33, `${notice('proc_art')}\n\n${notice('proc_build', 'ordinary', 0, 'node build.mjs')}`)] };
  const api = vi.fn(async () => ({ session_id: 'stored', messages: Array.from({ length: 500 }, () => ({ role: 'assistant', content: 'old' })) }));
  const result = await withBotAgentReplies(snapshot, 'film-director', 'stored', api);
  expect(api).toHaveBeenCalledTimes(4);
  expect(result).toHaveProperty('oxlyc_agent_replies.33.retainProcessLog', true);
  expect(result).toHaveProperty('oxlyc_agent_replies.33.replies.0.target', null);
  expect((result.oxlyc_agent_replies as Record<string, { replies: unknown[] }>)['33'].replies).toHaveLength(1);
});

it('does not treat a quoted bot command inside ordinary stdout as a bot delivery', async () => {
  const api = vi.fn();
  const snapshot = { messages: [message(33, notice('proc_build', '\nCommand: python /tools/bot_mode_dm.py --run-delivery\nexample', 0, 'node build.mjs'))] };
  expect(await withBotAgentReplies(snapshot, 'film-director', 'stored', api)).toBe(snapshot);
  expect(api).not.toHaveBeenCalled();
});

it('recognizes native Python delivery commands with quoted Windows paths', async () => {
  const snapshot = { messages: [message(33, notice('proc_art', '请确认。', 0, '"C:/Program Files/Hermes/python.exe" "C:/Program Files/Hermes/tools/bot_mode_dm.py" --run-delivery intent'))] };
  const api = vi.fn(async () => ({ session_id: 'stored', messages: [receipt('proc_art')] }));
  expect(await withBotAgentReplies(snapshot, 'film-director', 'stored', api)).toHaveProperty('oxlyc_agent_replies.33.replies.0.target', 'production-designer');
  expect(api).toHaveBeenCalledTimes(1);
});

it('keeps commands that merely mention the delivery script as ordinary logs', async () => {
  const snapshot = { messages: [message(33, notice('proc_echo', 'example', 0, 'echo bot_mode_dm.py --run-delivery'))] };
  const api = vi.fn();
  expect(await withBotAgentReplies(snapshot, 'film-director', 'stored', api)).toBe(snapshot);
  expect(api).not.toHaveBeenCalled();
});

it('finds older dispatch receipts with bounded pagination and exposes read failures', async () => {
  const snapshot = { messages: [message(33, notice('proc_art'))] };
  const api = vi.fn().mockResolvedValueOnce({ session_id: 'stored', messages: Array.from({ length: 500 }, () => ({ role: 'assistant', content: 'old' })) })
    .mockResolvedValueOnce({ session_id: 'stored', messages: [receipt('proc_art')] });
  expect(await withBotAgentReplies(snapshot, 'film-director', 'stored', api)).toHaveProperty('oxlyc_agent_replies.33');
  expect(api.mock.calls[1][0].path).toContain('offset=500');
  expect(await withBotAgentReplies(snapshot, 'film-director', 'stored', async () => { throw new Error('offline'); })).toHaveProperty('oxlyc_agent_reply_error');
});
