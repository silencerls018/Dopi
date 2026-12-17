import { afterEach, beforeEach, expect, test, vi } from 'vitest';
import { resolveApp, withApp } from '../resources/doubao-bridge/upstream/app.mjs';
import { collectMedia, mediaResult } from '../resources/doubao-bridge/media.mjs';

vi.mock('node:timers/promises', () => ({
  setTimeout: async (ms, _, { signal }) => { signal.throwIfAborted(); vi.setSystemTime(Date.now() + ms); },
}));
beforeEach(() => { vi.useFakeTimers({ toFake: ['Date'] }); });
afterEach(() => { vi.useRealTimers(); });

const turn = { conversationId: '501', runId: '123', localMessageId: 'local' };
const request = { modelName: 'Seedance 2.0 Fast', mediaAbility: { ability_type: 17,
  ability_param: JSON.stringify({ ratio: 'auto', model: 'native_fast', duration: 4 }) } };
const root = { user_type: 1, message_id: turn.runId, local_message_id: turn.localMessageId,
  ext: { chat_ability: JSON.stringify(request.mediaAbility) } };
const reply = (content, patch = {}) => ({ user_type: 2, message_id: '124', bot_reply_message_id: turn.runId,
  ext: { is_finish: '1' }, content_block: [{ content }], ...patch });
const clip = status => ({ creation_block: { creations: [{ type: 2, video: { status, vid: 'clip' } }] } });
const text = reply({ text_block: { text: '已收到，稍等。' } });
const foreign = reply(clip(3), { bot_reply_message_id: '122', message_id: '125' });
function watch(sequence, onProgress, signal = new AbortController().signal) {
  const client = { close() {}, evaluate: vi.fn(async expression =>
    expression.includes('get_play_info') ? 'https://media.byteimg.com/clip' : { params: { aid: '582478', device_id: 'fixture' } }), imRequest: vi.fn(async () => {
    const event = sequence.length > 1 ? sequence.shift() : sequence[0];
    if (event instanceof Error) throw event;
    return { batch_get_conv_info_downlink_body: { conversation_info_list: [
      { conversation_id: turn.conversationId, messages: [root, ...[event].flat(), foreign] },
    ] } };
  }) };
  const result = withApp(resolveApp('doubao', {}), () =>
    collectMedia(client, turn, 'video', request, signal, async () => {}, onProgress));
  return { client, result };
}

const confirmation = reply({ text_block: { text: '我将基于上传图片生成一条 4 秒横版视频，请先确认参数：\n**视频生成参数确认**\n模型：Seedance 2.0 Fast\n比例：16:9' } });

test.each([
  [confirmation, 'parameters'],
  [reply({ interaction_ask_block: { status: 1 } }), 'confirmation'],
  [reply({ quick_reply_block: { status: 1, scene: 2 } }), 'confirmation'],
  [reply({ text_block: { text: '暂时无法为你生成视频，token=secret' } }), 'attention'],
  [reply({ text_block: { text: '生成次数已用完' } }), 'attention'],
])('pauses only after stable input is required and keeps the chat private (%s)', async (event, reason) => {
  const states = [], start = Date.now();
  const { result, client } = watch([event], value => states.push(value));
  await expect(result).rejects.toMatchObject({ code: 'DOUBAO_MEDIA_PENDING', doubaoPauseReason: reason });
  await expect(result).rejects.not.toThrow(/secret|Seedance/);
  expect(states).toEqual(Array(2).fill(reason === 'parameters' ? 'confirmation' : reason));
  expect(Date.now() - start).toBe(6000);
  expect(client.imRequest).toHaveBeenCalledTimes(2);
});

test('a manual follow-up stops the confirmation suggestion but never imports a sibling video', async () => {
  const manual = { user_type: 1, message_id: '126', content_block: [{ content: { text_block: { text: '确认生成' } } }] };
  const sibling = reply(clip(3), { message_id: '127', bot_reply_message_id: '126' });
  const states = [];
  const { result, client } = watch([confirmation, [confirmation, manual, sibling]], state => states.push(state));
  await expect(result).rejects.toMatchObject({ code: 'DOUBAO_MEDIA_PENDING', doubaoPauseReason: 'continued' });
  expect(states).toEqual(['confirmation', 'checking', 'checking']);
  expect(client.evaluate.mock.calls.some(([expression]) => expression.includes('get_play_info'))).toBe(false);
  await expect(watch([[confirmation, { ...manual, message_id: '100' }, { ...manual, status: 1 }]]).result)
    .rejects.toMatchObject({ doubaoPauseReason: 'parameters' });
  await expect(watch([[confirmation, manual], [reply(clip(3)), manual, sibling]]).result)
    .resolves.toMatchObject({ url: 'https://media.byteimg.com/clip' });
});

test('a changing reply, read interruption or active creation overrides a possible confirmation', async () => {
  const messages = [];
  const loading = reply({ ...clip(2), text_block: { text: '请先确认参数' } });
  const { result } = watch([confirmation, { ...confirmation, message_id: '134' }, new Error('offline'),
    confirmation, loading, loading, reply(clip(3))], state => messages.push(state));
  await expect(result).resolves.toMatchObject({ url: 'https://media.byteimg.com/clip' });
  expect(messages).toEqual(['confirmation', 'confirmation', 'checking', 'confirmation', 'generating', 'generating', 'retrieving']);
});

test('ignores a different turn, unfinished text and a negated prompt for confirmation', async () => {
  const notify = vi.fn();
  for (const [status, message] of [['completed', { ...confirmation, bot_reply_message_id: '500' }],
    ['running', confirmation], ['completed', reply({ text_block: { text: '无需确认参数，已开始生成。' } })]]) {
    expect(mediaResult({ root, result: { ...turn, status }, messages: [message] }, turn, 'video', request, notify)).toBeNull();
    expect(notify).toHaveBeenLastCalledWith('accepted');
  }
});

test('a finished chat message for minutes is not a failed video, even before the first card arrives', async () => {
  const start = Date.now(), states = [];
  const { client, result } = watch([...Array(25).fill(text), reply({ creation_loading_block: {} }),
    reply(clip(2)), reply(clip(3))], state => states.push(state));
  await expect(result).resolves.toMatchObject({ url: 'https://media.byteimg.com/clip', conversationId: turn.conversationId });
  expect(Date.now() - start).toBe(27 * 6000);
  expect(client.imRequest).toHaveBeenCalledTimes(28);
  expect(states).toEqual([...Array(25).fill('accepted'), 'generating', 'generating', 'retrieving']);
});

test('stops on a failed creation even when the chat reply itself is complete', async () => {
  const { result } = watch([text, reply(clip(4))]);
  await expect(result).rejects.toThrow('豆包已报告生成失败');
});

test('shows the confirmation control, stays on the same receipt across read errors and allows cancellation', async () => {
  const states = [];
  const { result } = watch([reply({ interaction_ask_block: { status: 1 } }), new Error('network'), text,
    reply(clip(1)), reply({}, { content_status: 120 })], state => states.push(state));
  await expect(result).rejects.toThrow('已停止');
  expect(states).toEqual(['confirmation', 'checking', 'accepted', 'generating']);
});

test.each([[text, 600], [new Error('offline'), 6]])('unconfirmed work pauses for recovery instead of inventing a failure', async (event, count) => {
  const { client, result } = watch([event]);
  await expect(result).rejects.toMatchObject({ code: 'DOUBAO_MEDIA_PENDING' });
  expect(client.imRequest).toHaveBeenCalledTimes(count);
});

test('only classifies a reason on an actual failure, without exposing the original reply', async () => {
  const sensitive = reply({ text_block: { text: '额度不足 token=secret' } }, { content_status: 500 });
  const { result } = watch([sensitive]);
  await expect(result).rejects.toThrow('额度不足');
  await expect(result).rejects.not.toThrow('secret');
  const snapshot = { root, result: { ...turn, status: 'completed' }, messages: [sensitive] };
  const notify = vi.fn();
  expect(mediaResult(snapshot, turn, 'video', request, notify)).toBeNull();
  expect(notify).toHaveBeenCalledWith('attention');
  snapshot.messages = [reply(clip(3))];
  expect(mediaResult(snapshot, turn, 'video', request)).toEqual({ vid: 'clip' });
});

test('partial metadata cannot fail a loading card or approve an unverified file', () => {
  const notify = vi.fn();
  const snapshot = { root: { ...root, ext: {} }, result: { ...turn, status: 'completed' }, messages: [reply(clip(2))] };
  expect(mediaResult(snapshot, turn, 'video', request, notify)).toBeNull();
  expect(notify).toHaveBeenCalledWith('generating');
  snapshot.messages = [reply(clip(3))];
  expect(() => mediaResult(snapshot, turn, 'video', request)).toThrow('核对');
});
