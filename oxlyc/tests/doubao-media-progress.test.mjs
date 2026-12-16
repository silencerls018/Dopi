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
      { conversation_id: turn.conversationId, messages: [root, event, foreign] },
    ] } };
  }) };
  const result = withApp(resolveApp('doubao', {}), () =>
    collectMedia(client, turn, 'video', request, signal, async () => {}, onProgress));
  return { client, result };
}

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
