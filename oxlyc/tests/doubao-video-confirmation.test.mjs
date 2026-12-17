import { createHash, randomUUID } from 'node:crypto';
import vm from 'node:vm';
import { afterEach, beforeEach, expect, test, vi } from 'vitest';
import { resolveApp, withApp } from '../resources/doubao-bridge/upstream/app.mjs';
import { collectMedia, reviewVideoConfirmation } from '../resources/doubao-bridge/media.mjs';
import { resumeMedia, reviewMedia } from '../resources/doubao-bridge/bridge.mjs';

const mockDesktop = vi.hoisted(() => ({ client: null }));
vi.mock('../resources/doubao-bridge/upstream/cdp.mjs', () => ({
  cdpStatus: async () => ({ available: true }),
  findChatTarget: async () => ({ webSocketDebuggerUrl: 'ws://127.0.0.1:9225/devtools/page/fixture' }),
  CdpClient: class { constructor() { return mockDesktop.client; } },
}));
vi.mock('../resources/doubao-bridge/compatibility.mjs', () => ({ inspectCompatibility: async () => ({ version: 'fixture' }) }));
vi.mock('node:timers/promises', () => ({
  setTimeout: async (ms, _, { signal }) => { signal.throwIfAborted(); vi.setSystemTime(Date.now() + ms); },
}));
beforeEach(() => { vi.useFakeTimers({ toFake: ['Date'] }); });
afterEach(() => { mockDesktop.client = null; vi.useRealTimers(); });

const receipt = { conversationId: '501', runId: '123', localMessageId: 'original-local' };
const controls = { ratio: '16:9', model: 'native_fast', duration: 4 };
const digest = keys => createHash('sha256').update(JSON.stringify(keys)).digest('hex');
const proof = { modelName: 'Seedance 2.0 Fast', controls, attachmentDigest: digest([]) };
const recap = '请先确认参数：\n**视频生成参数确认**\n模型：Seedance 2.0 Fast\n时长：4 秒\n比例：16:9\n创作方向：晴天，镜头向前推进';
const confirmationText = '确认按以上参数生成 1 条视频。';
const textBlock = text => ({ block_type: 10000, content: { text_block: { text } } });
const question = (id, local, text) => ({ user_type: 1, message_id: id, local_message_id: local,
  content_block: [textBlock(text)] });
const reply = (id, parent, block) => ({ user_type: 2, message_id: id, bot_reply_message_id: parent,
  ext: { is_finish: '1' }, content_block: [block] });
const video = (vid, status = 3) => ({ content: { creation_block: { creations: [
  { type: 2, video: { status, vid } },
] } } });
const desktop = work => withApp(resolveApp('doubao', {}), work);

// Use the production message builder and SSE reader with an isolated, in-memory
// desktop. No real network, native credentials, fixtures on disk or timers.
function fixture() {
  const root = question(receipt.runId, receipt.localMessageId, 'PRIVATE_ORIGINAL_PROMPT');
  root.ext = { chat_ability: JSON.stringify({ ability_type: 17, ability_param: JSON.stringify(controls) }) };
  const prompt = reply('124', receipt.runId, textBlock(recap));
  const conversation = { conversation_id: receipt.conversationId, status: 1, extra: '{"mode_id":"1"}',
    messages: [root, prompt] };
  const sim = { conversation, root, prompt, requests: [], videos: [], records: [], events: [],
    ack: { conversationId: receipt.conversationId, runId: '125' }, controller: new AbortController(),
    check: vi.fn(async () => {}), proof: { ...proof } };
  const context = vm.createContext({
    performance: { getEntriesByType: () => [{ name: 'https://www.doubao.com/im/conversation/batch_get?aid=582478&device_id=test' }] },
    window: { neotix: { runtimeStorage: { get: async () => 'test' } } },
    localStorage: { getItem: () => 'fixture' }, crypto: { randomUUID }, URL, URLSearchParams,
    AbortController, AbortSignal, TextDecoder, setTimeout, clearTimeout,
    fetch: async (url, options) => {
      const path = new URL(url).pathname, body = JSON.parse(options.body);
      if (path.endsWith('/get_play_info')) {
        sim.videos.push(body.vid);
        return Response.json({ data: { play_infos: [{ main: 'https://media.byteimg.com/' + body.vid }] } });
      }
      if (path !== '/chat/completion') throw new Error('Unexpected request');
      sim.events.push('send');
      sim.requests.push(body);
      if (sim.lostAck) throw new Error('PRIVATE_TRANSPORT_ERROR');
      return new Response('event: SSE_ACK\ndata: ' + JSON.stringify({
        ack_client_meta: { conversation_id: sim.ack.conversationId }, query_list: [{ question_id: sim.ack.runId }],
      }) + '\n\n');
    },
  });
  const client = { async connect() {}, close() {}, evaluate: expression => vm.runInContext(expression, context),
    imRequest: vi.fn(async (route, _, __, body) => {
      if (route !== 'conversation/batch_get' || body.conversation_id.join() !== receipt.conversationId)
        throw new Error('Unexpected conversation');
      const messages = [...conversation.messages];
      if (sim.requests.length && sim.followup) messages.push(...sim.followup(sim.requests[0].messages[0].local_message_id));
      return { batch_get_conv_info_downlink_body: { conversation_info_list: [{ ...conversation, messages }] } };
    }) };
  sim.client = client;
  sim.followup = local => [question('125', local, confirmationText), reply('126', '125', video('clip'))];
  sim.review = () => desktop(() => reviewVideoConfirmation(client, receipt, sim.proof, sim.controller.signal, sim.check));
  sim.collect = (options = {}) => desktop(() => collectMedia(client, receipt, 'video', sim.proof, sim.controller.signal,
    sim.check, undefined, undefined, { onConfirmation(record) {
      sim.events.push(record.runId ? 'accepted' : 'reserved');
      sim.records.push({ ...record });
    }, ...options }));
  return sim;
}

test('the bridge verifies the original account on review and again before dispatch', async () => {
  const sim = fixture();
  mockDesktop.client = sim.client;
  const account = createHash('sha256').update('fixture').digest('hex');
  const request = { executablePath: 'Doubao.exe', dataDir: 'fixture', expectedAccount: account, kind: 'video', turn: receipt, proof };
  const { token } = await reviewMedia(request, sim.controller.signal);
  const switched = { ...request, expectedAccount: 'c'.repeat(64), confirmationToken: token, onConfirmation: vi.fn() };
  const reads = sim.client.imRequest.mock.calls.length;
  expect(reads).toBeGreaterThan(0);
  await expect(reviewMedia(switched, sim.controller.signal)).rejects.toMatchObject({ code: 'DOUBAO_MEDIA_PENDING' });
  await expect(resumeMedia(switched, sim.controller.signal)).rejects.toMatchObject({ code: 'DOUBAO_MEDIA_PENDING' });
  expect(sim.client.imRequest).toHaveBeenCalledTimes(reads);
  expect(switched.onConfirmation).not.toHaveBeenCalled();
  expect(sim.requests).toHaveLength(0);
});

test('the public bridge follows a confirmed image-to-video request and rechecks the original image on recovery', async () => {
  const sim = fixture();
  mockDesktop.client = sim.client;
  const image = { uri: 'image/PRIVATE_REFERENCE' };
  sim.root.content_block.unshift({ content: { attachment_block: { attachments: [{ type: 1, image }] } } });
  const request = {
    executablePath: 'Doubao.exe', dataDir: 'fixture', expectedAccount: createHash('sha256').update('fixture').digest('hex'),
    kind: 'video', turn: receipt, proof: { ...proof, attachmentDigest: digest(['image:' + image.uri]) },
  };
  const { signal } = sim.controller;
  const review = await reviewMedia(request, signal);
  expect(review.text).toContain('晴天');
  const saved = [];
  await expect(resumeMedia({ ...request, confirmationToken: review.token, onConfirmation: r => saved.push({ ...r }) }, signal))
    .resolves.toMatchObject({ url: 'https://media.byteimg.com/clip' });
  expect(JSON.stringify([review, saved, sim.requests])).not.toMatch(/PRIVATE_REFERENCE|PRIVATE_ORIGINAL_PROMPT/);
  const confirmation = saved.at(-1);
  expect(confirmation.runId).toBe('125');
  image.uri = 'image/replaced';
  await expect(resumeMedia({ ...request, confirmation }, signal)).rejects.toMatchObject({ code: 'DOUBAO_MEDIA_PENDING' });
  expect(sim.videos).toEqual(['clip']);
  expect(sim.requests).toHaveLength(1);
});

test('only the reviewed parameter reply can send one text follow-up, and normal lookup remains read-only', async () => {
  const sim = fixture();
  const { token, text } = await sim.review();
  expect(text).toContain('Seedance 2.0 Fast');
  expect(text).not.toContain('PRIVATE_ORIGINAL_PROMPT');
  await expect(sim.collect()).rejects.toMatchObject({ code: 'DOUBAO_MEDIA_PENDING', doubaoPauseReason: 'parameters' });
  expect(sim.requests).toHaveLength(0);
  await expect(sim.collect({ confirmationToken: token })).resolves.toMatchObject({
    conversationId: receipt.conversationId, url: 'https://media.byteimg.com/clip',
  });
  expect(sim.events).toEqual(['reserved', 'send', 'accepted']);
  const [body] = sim.requests;
  expect(body.client_meta.conversation_id).toBe(receipt.conversationId);
  expect(body.option).toMatchObject({ need_create_conversation: false, agent_mode: 2 });
  expect(body.option).not.toHaveProperty('action_bar_skill_id');
  expect(body).not.toHaveProperty('chat_ability');
  const localMessageId = body.messages[0].local_message_id;
  expect(localMessageId).toBeTruthy();
  expect(localMessageId).not.toBe(receipt.localMessageId);
  expect(body.messages).toEqual([expect.objectContaining({ content_block: [expect.objectContaining(textBlock(confirmationText))] })]);
  expect(sim.records).toEqual([{ localMessageId, replyId: '124', token }, { localMessageId, replyId: '124', token, runId: '125' }]);
  expect(JSON.stringify([body, sim.records])).not.toMatch(/PRIVATE_ORIGINAL_PROMPT|晴天/);
  expect(sim.videos).toEqual(['clip']);
  // A later, unrelated creation must not replace this exact confirmed turn after restart.
  sim.followup = local => [question('125', local, confirmationText), reply('126', '125', video('clip')),
    question('127', 'foreign', 'other'), reply('128', '127', video('unrelated'))];
  await expect(sim.collect({ confirmation: sim.records[1] })).resolves.toMatchObject({ url: 'https://media.byteimg.com/clip' });
  expect(sim.requests).toHaveLength(1);
  expect(sim.videos).toEqual(['clip', 'clip']);
});

test.each([
  ['Work mode', sim => { sim.conversation.extra = '{"mode_id":"3"}'; }],
  ['unknown mode', sim => { delete sim.conversation.extra; }],
  ['different chat', sim => { sim.conversation.conversation_id = '502'; }],
  ['missing original local ID', sim => { delete sim.root.local_message_id; }],
  ['missing original parameters', sim => { delete sim.root.ext.chat_ability; }],
  ['mismatched local message', sim => { sim.root.local_message_id = 'other'; }],
  ['changed duration', sim => { sim.proof.controls = { ...controls, duration: 8 }; }],
  ['missing original attachment', sim => { sim.proof.attachmentDigest = digest(['image:first']); }],
  ['unfinished reply', sim => { sim.prompt.content_status = 100; }],
  ['authorization', sim => { sim.prompt.content_block.push({ content: { quick_reply_block: { status: 1, scene: 2 } } }); }],
  ['native tool', sim => { sim.prompt.content_block.push({ content: { generic_tool_block: {} } }); }],
  ['sensitive reply', sim => { sim.prompt.content_block = [textBlock(recap + '\ntoken=PRIVATE_VALUE')]; }],
  ['an unrelated link', sim => { sim.prompt.content_block = [textBlock(recap + '\nhttps://example.org/')]; }],
  ['active creation', sim => { sim.prompt.content_block.push(video('working', 2)); }],
  ['manual reply', sim => { sim.conversation.messages.push(question('125', 'manual', confirmationText)); }],
  ['unclear reply', sim => { sim.prompt.content_block = [textBlock('请查看消息')]; }],
])('does not offer a confirmation for %s', async (_, change) => {
  const sim = fixture();
  change(sim);
  const attempt = sim.review();
  await expect(attempt).rejects.toThrow();
  await expect(attempt).rejects.not.toThrow(/PRIVATE_VALUE|PRIVATE_ORIGINAL_PROMPT|晴天/);
  expect(sim.requests).toHaveLength(0);
});

test.each([
  ['same message with edited creative direction', sim => { sim.prompt.content_block = [textBlock(recap.replace('晴天', '雪景'))]; }],
  ['different reply with identical text', sim => { sim.prompt.message_id = '130'; }],
  ['manual message added during review', sim => { sim.conversation.messages.push(question('125', 'manual', confirmationText)); }],
  ['account switched', sim => { sim.check.mockRejectedValue(new Error('account changed')); }],
  ['user cancelled', sim => { sim.controller.abort(); }],
])('revalidates at dispatch and blocks a stale confirmation (%s)', async (_, change) => {
  const sim = fixture();
  const { token } = await sim.review();
  change(sim);
  await expect(sim.collect({ confirmationToken: token })).rejects.toThrow();
  expect(sim.requests).toHaveLength(0);
  expect(sim.records).toHaveLength(0);
});

test('a checkpoint failure prevents dispatch, and an unreviewed token cannot authorize a send', async () => {
  const sim = fixture();
  const { token } = await sim.review();
  await expect(sim.collect({ confirmationToken: '0'.repeat(64) })).rejects.toThrow();
  await expect(sim.collect({ confirmationToken: token, onConfirmation() { throw new Error('disk full'); } })).rejects.toThrow('尚未发送');
  expect(sim.requests).toHaveLength(0);
});

test('a late result on the original turn needs no confirmation and must not trigger a second job', async () => {
  const sim = fixture();
  sim.root.content_block.unshift({ content: { attachment_block: { attachments: [{ type: 1, image: { uri: 'image/ref' } }] } } });
  sim.proof.attachmentDigest = digest(['image:image/ref']);
  const { token } = await sim.review();
  sim.conversation.messages.push(reply('128', receipt.runId, video('original')));
  await expect(sim.collect({ confirmationToken: token })).resolves.toMatchObject({ url: 'https://media.byteimg.com/original' });
  expect(sim.events).toHaveLength(0);
});

test('a rejected creation on the exact confirmation is reported and never retried', async () => {
  const sim = fixture();
  const { token } = await sim.review();
  sim.followup = local => [question('125', local, confirmationText), reply('126', '125', video('rejected', 4))];
  await expect(sim.collect({ confirmationToken: token })).rejects.toThrow('豆包已报告生成失败');
  expect(sim.requests).toHaveLength(1);
  expect(sim.videos).toHaveLength(0);
});

test('another request for confirmation after the first one cannot authorize a second reply', async () => {
  const sim = fixture();
  const { token } = await sim.review();
  sim.followup = local => [question('125', local, confirmationText), reply('126', '125', textBlock(recap))];
  await expect(sim.collect({ confirmationToken: token })).rejects.toMatchObject({
    code: 'DOUBAO_MEDIA_PENDING', doubaoPauseReason: 'sent',
  });
  const confirmation = sim.records.at(-1);
  expect(confirmation).toMatchObject({ runId: '125' });
  await expect(sim.collect({ confirmationToken: token, confirmation })).rejects.toThrow();
  expect(sim.requests).toHaveLength(1);
});

test('lost acknowledgement remains read-only until the persisted local ID is observed', async () => {
  const sim = fixture();
  const { token } = await sim.review();
  sim.lostAck = true;
  sim.followup = undefined;
  const attempt = sim.collect({ confirmationToken: token });
  await expect(attempt).rejects.toMatchObject({ code: 'DOUBAO_MEDIA_PENDING' });
  await expect(attempt).rejects.not.toThrow(/PRIVATE/);
  expect(sim.events).toEqual(['reserved', 'send']);
  const [confirmation] = sim.records;
  await expect(sim.collect({ confirmation })).rejects.toMatchObject({
    code: 'DOUBAO_MEDIA_PENDING', doubaoPauseReason: 'uncertain',
  });
  sim.followup = local => [question('125', local, confirmationText), reply('126', '125', video('recovered'))];
  await expect(sim.collect({ confirmation })).resolves.toMatchObject({ url: 'https://media.byteimg.com/recovered' });
  expect(sim.records.at(-1)).toEqual({ ...confirmation, runId: '125' });
  expect(sim.requests).toHaveLength(1);
});

test.each([
  ['wrong chat', { conversationId: '777', runId: '125' }],
  ['original question', receipt],
  ['parameter recap', { conversationId: receipt.conversationId, runId: '124' }],
])('an invalid confirmation acknowledgement (%s) cannot replace the original receipt', async (_, ack) => {
  const sim = fixture();
  const { token } = await sim.review();
  sim.ack = ack;
  sim.followup = undefined;
  await expect(sim.collect({ confirmationToken: token })).rejects.toMatchObject({
    code: 'DOUBAO_MEDIA_PENDING', doubaoPauseReason: 'uncertain',
  });
  expect(sim.events).toEqual(['reserved', 'send']);
  expect(sim.videos).toHaveLength(0);
});

test.each([
  ['local ID', local => question('125', local + '-other', confirmationText)],
  ['server ID', local => question('127', local, confirmationText)],
  ['text', local => question('125', local, '确认生成别的内容')],
])('never downloads a video under a forged confirmation %s', async (_, forge) => {
  const sim = fixture();
  const { token } = await sim.review();
  sim.followup = local => {
    const message = forge(local);
    return [message, reply('128', message.message_id, video('forged'))];
  };
  await expect(sim.collect({ confirmationToken: token })).rejects.toThrow();
  expect(sim.requests).toHaveLength(1);
  expect(sim.videos).toHaveLength(0);
});
