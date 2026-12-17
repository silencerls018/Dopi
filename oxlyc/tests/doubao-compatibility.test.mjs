import { expect, test, vi } from 'vitest';
import vm from 'node:vm';
import { randomUUID } from 'node:crypto';
import { inspectCompatibility } from '../resources/doubao-bridge/compatibility.mjs';
import { sendChatCompletion, switchConversationModel } from '../resources/doubao-bridge/upstream/protocol.mjs';
import { resolveApp, withApp } from '../resources/doubao-bridge/upstream/app.mjs';
import { hasNativeActions } from '../resources/doubao-bridge/native-actions.mjs';

function renderer(version, overrides = {}) {
  const requests = [];
  const context = vm.createContext({
    performance: { getEntriesByType: () => [{ name: `https://www.doubao.com/im/conversation/batch_get?aid=582478&device_id=fixture${version ? '&doubao_pc_version=' + version : ''}` }] },
    window: { neotix: { runtimeStorage: { get: async () => 'fixture-client-env' } } },
    crypto: { randomUUID }, URL: globalThis.URL, URLSearchParams: globalThis.URLSearchParams,
    AbortController: globalThis.AbortController, AbortSignal: globalThis.AbortSignal,
    TextDecoder: globalThis.TextDecoder, ReadableStream: globalThis.ReadableStream,
    setTimeout: globalThis.setTimeout, clearTimeout: globalThis.clearTimeout,
    fetch: async (url, options) => {
      const body = JSON.parse(options.body);
      requests.push({ url, body });
      if (body.cmd === 1114) return globalThis.Response.json({ status_code: 0 });
      return new globalThis.Response(`event: SSE_ACK\ndata: ${JSON.stringify({ ack_client_meta: { conversation_id: '12345678901234' }, query_list: [{ question_id: '23456789012345' }] })}\n\n`);
    },
    ...overrides,
  });
  return { requests, evaluate: expression => vm.runInContext(expression, context), close: () => {} };
}
const inDoubao = work => withApp(resolveApp('doubao', {}), work);

test.each(['2.32.6', '2.34.6', '99.0.1', undefined])('accepts compatible desktop %s without a version allowlist', async version => {
  const client = renderer(version);
  const result = await inDoubao(() => inspectCompatibility(client));
  expect(result.version).toBe(version || '未知版本');
  expect(client.requests).toEqual([]); // Discovery must not generate a chat.
});
test('reports the missing capability even on a previously validated version', async () => {
  await expect(inDoubao(() => inspectCompatibility(renderer('2.34.6', { TextDecoder: undefined })))).rejects.toThrow('缺少消息传输能力 TextDecoder');
});
test('a cold desktop becomes ready after the first chat resource, without a model send', async () => {
  const getEntriesByType = vi.fn().mockReturnValueOnce([]).mockReturnValue([
    { name: 'https://www.doubao.com/im/conversation/batch_get?aid=582478&device_id=fixture&doubao_pc_version=2.39.20' },
  ]);
  const client = renderer(undefined, { performance: { getEntriesByType } });
  await expect(inDoubao(() => inspectCompatibility(client))).resolves.toEqual({ version: '2.39.20' });
  expect(getEntriesByType).toHaveBeenCalledTimes(2);
  expect(client.requests).toEqual([]);
});
test('stops waiting at the desktop deadline and asks to open chat without sending anything', async () => {
  vi.useFakeTimers({ toFake: ['Date'] });
  try {
    const getEntriesByType = vi.fn(() => {
      vi.setSystemTime(Date.now() + 8000);
      return [];
    });
    const client = renderer(undefined, { performance: { getEntriesByType } });
    await expect(inDoubao(() => inspectCompatibility(client))).rejects.toThrow(/^豆包聊天页尚未就绪.*无需发送消息。$/);
    expect(getEntriesByType).toHaveBeenCalledOnce();
    expect(client.requests).toEqual([]);
  } finally { vi.useRealTimers(); }
});
test('cancellation interrupts the desktop wait before a second probe', async () => {
  const controller = new globalThis.AbortController();
  const getEntriesByType = vi.fn(() => {
    controller.abort();
    return [];
  });
  const client = renderer(undefined, { performance: { getEntriesByType } });
  await expect(inDoubao(() => inspectCompatibility(client, controller.signal))).rejects.toMatchObject({ name: 'AbortError' });
  expect(getEntriesByType).toHaveBeenCalledOnce();
  expect(client.requests).toEqual([]);
});
test('rejects another application identity regardless of version', async () => {
  const getEntriesByType = vi.fn(() => [{ name: 'https://www.doubao.com/im/test?aid=other&device_id=fixture' }]);
  const client = renderer('2.34.6', { performance: { getEntriesByType } });
  await expect(inDoubao(() => inspectCompatibility(client))).rejects.toThrow('Runtime identity does not match');
  expect(getEntriesByType).toHaveBeenCalledOnce();
  expect(client.requests).toEqual([]);
});
test('new protocol retains model metadata and creates an isolated cloud conversation', async () => {
  const client = renderer('2.34.6');
  const model = { key: 'new-account-model', ndt: 10002, provider: 'example-provider', extraParams: { provider_id: 'example-provider', memory_profile: '256k' } };
  const result = await inDoubao(() => sendChatCompletion(client, {
    conversationId: null, model, mode: 'chat', message: 'synthetic test', timeoutMs: 1000, waitForReply: false,
    taskContext: { runtime: 'cloud', projectId: '', projectContext: {}, previousAgentParam: {} },
  }));
  expect(result).toMatchObject({ conversationId: '12345678901234', runId: '23456789012345' });
  expect(client.requests).toHaveLength(1);
  const body = client.requests[0].body;
  expect(body.client_meta.conversation_id).toBe('');
  expect(body.option.need_create_conversation).toBe(true);
  expect(body.option.agent_mode).toBe(2);
  expect(body.ext.agent_mode).toBe('2');
  expect(body.option.conversation_init_ext).toEqual({ mode_id: '1', model_item_key: model.key });
  expect(body.option.aggregate_params.mode_id).toBe('1');
  expect(body.user_context).toEqual([]);
  expect(body.option.model_config).toEqual({ model_item_key: model.key, model_extra_params: model.extraParams });
  expect(body.option.aggregate_params.provider_id).toBe(model.provider);
  expect(JSON.parse(body.ext.general_task_param)).toMatchObject({ runtime_type: 1, agent_task_param: { runtime_type: 1 } });
  expect(JSON.parse(body.ext.general_task_param)).not.toHaveProperty('client_option');
});
test.each([undefined, 'chat'])('uses chat for creation, model switch and continuation (mode=%s)', async mode => {
  const client = renderer('2.40.20');
  const options = { ...(mode && { mode }), message: 'synthetic', timeoutMs: 1000, waitForReply: false };
  const model = { key: 'first', ndt: 1, extraParams: {} };
  await inDoubao(async () => {
    const { conversationId } = await sendChatCompletion(client, { ...options, model });
    await switchConversationModel(client, conversationId, 'second', '4', mode);
    await sendChatCompletion(client, { ...options, conversationId, model: { ...model, key: 'second' },
      taskContext: { runtime: 'cloud' } });
  });
  expect(client.requests).toHaveLength(3);
  const [first, change, next] = client.requests.map(req => req.body);
  expect(first.option.conversation_init_ext.mode_id).toBe('1');
  expect(change.uplink_body.modify_conversation_uplink_body).toMatchObject({
    conversation_id: '12345678901234', model_item_key: 'second', reasoning_effort: '4', mode_id: '1',
  });
  expect(next.client_meta.conversation_id).toBe('12345678901234');
  expect(next.option.need_create_conversation).toBe(false);
  expect(next.option.model_config.model_item_key).toBe('second');
  for (const body of [first, next]) {
    expect(body.option.agent_mode).toBe(2);
    expect(body.option.aggregate_params).toMatchObject({ mode_id: '1', agent_mode: '2' });
    expect(body.ext.agent_mode).toBe('2');
    expect(body.option.general_task_param.runtime_type).toBe(1);
    expect(body.option.general_task_param).not.toHaveProperty('client_option');
  }
});
test('rejects inline native actions even when no task or artifact was reported', () => {
  const snapshot = content => ({messages:[{content_block:[{block_type:10024,content}]}],nodes:[]});
  expect(hasNativeActions(snapshot({generic_tool_block:{tool_name:'read_file',status:4}}))).toBe(true);
  expect(hasNativeActions(snapshot({file_operation_block:{operation_type:1}}))).toBe(true);
  expect(hasNativeActions(snapshot({text_block:{text:'a JSON proposal'}}))).toBe(false);
});
test('canvas dispatch checkpoint runs before fetch and can prevent sending after cancellation', async () => {
  const client = renderer('2.35.8');
  await expect(inDoubao(() => sendChatCompletion(client, { conversationId: null, model: { key: '0', ndt: 0, provider: '' }, mode: 'chat',
    message: 'synthetic', timeoutMs: 1000, waitForReply: false, taskContext: { runtime: 'cloud' },
    onDispatch: () => { throw new Error('cancelled before dispatch'); },
  }))).rejects.toThrow('cancelled before dispatch');
  expect(client.requests).toHaveLength(0);
});
