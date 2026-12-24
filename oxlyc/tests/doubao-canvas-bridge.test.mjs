import crypto from 'node:crypto';
import { beforeEach, describe, expect, it, vi } from 'vitest';

const fixture = vi.hoisted(() => ({ send: vi.fn(), switchModel: vi.fn(), metadata: vi.fn(), wait: vi.fn(), stop: vi.fn(), read: vi.fn(), account: 'fixture-account', clients: [] }));
vi.mock('../resources/doubao-bridge/upstream/cdp.mjs', () => ({
  cdpStatus: async () => ({ available: true }), findChatTarget: async () => ({ webSocketDebuggerUrl: 'ws://127.0.0.1:9225/devtools/page/fixture' }),
  CdpClient: class { constructor() { fixture.clients.push(this); } async connect() {} close() {} async evaluate() { return fixture.account; } },
}));
vi.mock('../resources/doubao-bridge/compatibility.mjs', () => ({ inspectCompatibility: async () => ({ version: 'fixture' }) }));
vi.mock('../resources/doubao-bridge/upstream/protocol.mjs', async importOriginal => ({ ...(await importOriginal()), sendChatCompletion: fixture.send, switchConversationModel: fixture.switchModel }));
vi.mock('../resources/doubao-bridge/upstream/turns.mjs', () => ({ imRequest: fixture.metadata, waitTurn: fixture.wait, stopTurn: fixture.stop, readTurn: fixture.read, messageBlocks: message => message.content_block || [], messageText: message => message.text || '' }));
import { resumeMedia, run, runCanvas, runMedia } from '../resources/doubao-bridge/bridge.mjs';
const receipt = { conversationId: '123456789012345', runId: '987654321012345' };
const localMessageId = '2e6472c7-7e2a-4153-abab-1c8b4b492c21';
const options = () => ({ executablePath: 'Doubao.exe', dataDir: 'fixture', account: crypto.createHash('sha256').update('fixture-account').digest('hex'),
  model: { key: 'chosen-model', ndt: 0, provider: '' }, prompt: 'synthetic request', timeoutMs: 5000 });
beforeEach(() => {
  vi.clearAllMocks(); fixture.clients.length = 0; fixture.account = 'fixture-account';
  fixture.send.mockImplementation(async (_client, input) => { input.onDispatch?.(); input.onReceipt(receipt); return receipt; });
  fixture.switchModel.mockResolvedValue({});
  fixture.metadata.mockResolvedValue({ batch_get_conv_info_downlink_body: {
    conversation_info_list: [{ conversation_id: receipt.conversationId, extra: '{"mode_id":"1"}' }],
  } });
  fixture.wait.mockResolvedValue({ ...receipt, status: 'completed', reply: { text: 'answer' } });
  fixture.stop.mockResolvedValue({ stopped: true }); fixture.read.mockResolvedValue({ messages: [], nodes: [] });
});
describe('Doubao canvas-specific bridge and unchanged BOT entry', () => {
  it('recovers only the original media turn under its submitting account, without dispatching', async () => {
    const turn = { ...receipt, localMessageId };
    const controls = { model: 'native_key', ratio: 'auto' };
    const input = { ...options(), expectedAccount: options().account, turn, kind: 'image',
      proof: { controls, modelName: 'Seedream 5.5', attachmentDigest: crypto.createHash('sha256').update('[]').digest('hex') } };
    const resume = () => resumeMedia(input, new AbortController().signal);
    fixture.account = 'other';
    await expect(resume()).rejects.toMatchObject({ code: 'DOUBAO_MEDIA_PENDING' });
    expect(fixture.read).not.toHaveBeenCalled();
    fixture.account = 'fixture-account';
    const ability = { ability_type: 3, ability_param: JSON.stringify({ ability_param: controls }) };
    const source = { status: 2, image_ori: { url: 'https://media.byteimg.com/image' } };
    fixture.read.mockResolvedValue({ root: { message_id: turn.runId, local_message_id: localMessageId, ext: { chat_ability: ability } },
      result: { ...turn, status: 'completed' }, messages: [{ user_type: 2, bot_reply_message_id: turn.runId,
        content_block: [{ content: { creation_block: { creations: [{ type: 1, image: source }] } } }] }] });
    await expect(resume()).resolves.toMatchObject({ url: source.image_ori.url });
    expect(fixture.read.mock.calls[0].slice(1)).toEqual([turn.conversationId, expect.objectContaining({ runId: turn.runId })]);
    input.proof.attachmentDigest = 'c'.repeat(64);
    await expect(resume()).rejects.toThrow('参考图');
    expect(fixture.send).not.toHaveBeenCalled();
  });
  it('resumes a pre-ACK checkpoint read-only after restart under the original account', async () => {
    const proof = { modelName: 'Seedream 5.5', controls: { model: 'native', ratio: 'auto' },
      messageDigest: crypto.createHash('sha256').update(JSON.stringify('my prompt')).digest('hex'),
      attachmentDigest: crypto.createHash('sha256').update('[]').digest('hex') };
    const turn = { conversationId: receipt.conversationId, localMessageId, runId: '' };
    const onRecovered = vi.fn();
    const input = { ...options(), expectedAccount: options().account, turn, proof, kind: 'image', onRecovered };
    const resume = changes => resumeMedia({ ...input, ...changes }, new AbortController().signal);
    for (const change of [{ turn: { ...turn, conversationId: '' } }, { confirmationToken: 'unexpected' }, { expectedAccount: '0'.repeat(64) }])
      await expect(resume(change)).rejects.toMatchObject({ code: 'DOUBAO_MEDIA_PENDING' });
    expect(fixture.read).not.toHaveBeenCalled();
    const root = { message_id: receipt.runId, local_message_id: localMessageId, user_type: 1, text: 'my prompt',
      ext: { chat_ability: { ability_type: 3, ability_param: { ability_param: proof.controls } } } };
    const conversation = { conversation_id: turn.conversationId, extra: '{"mode_id":"1"}', messages: [root] };
    const url = 'https://media.byteimg.com/image';
    const snapshot = { root, conversation, result: { ...receipt, status: 'completed' },
      messages: [{ user_type: 2, bot_reply_message_id: receipt.runId, content_block: [{ content: { creation_block: {
        creations: [{ type: 1, image: { status: 2, image_ori: { url } } }] } } }] }] };
    fixture.read.mockResolvedValueOnce({ ...snapshot, conversation: { ...conversation, messages: [root, root] } });
    await expect(resume()).rejects.toMatchObject({ code: 'DOUBAO_MEDIA_PENDING' });
    expect(onRecovered).not.toHaveBeenCalled();
    fixture.read.mockResolvedValue(snapshot);
    await expect(resume()).resolves.toMatchObject({ url });
    expect(onRecovered).toHaveBeenCalledExactlyOnceWith({ ...turn, runId: receipt.runId });
    expect(fixture.read.mock.calls.at(-2)[2]).toMatchObject({ localMessageId });
    expect(fixture.read.mock.calls.at(-1)[2]).toMatchObject({ runId: receipt.runId });
    expect(fixture.send).not.toHaveBeenCalled();
  });
  it('reconnects to observe the same accepted run after a status read times out', async () => {
    const cause=Object.assign(new Error('status read timed out'),{code:'timeout'});
    fixture.wait.mockRejectedValueOnce(new Error('Could not confirm task state',{cause}));
    await expect(runCanvas(options(),new AbortController().signal)).resolves.toMatchObject(receipt);
    expect(fixture.wait.mock.calls[1][2]).toMatchObject({runId:receipt.runId,observeOnly:true});
    expect(fixture.send).toHaveBeenCalledOnce(); expect(fixture.stop).not.toHaveBeenCalled();
  });
  it('waits past the acknowledged canvas request deadline without cancelling or sending again', async () => {
    vi.useFakeTimers();
    try {
      fixture.wait.mockImplementationOnce(async (_client, _id, { deadline }) => {
        expect(deadline).toBe(Infinity);
        await vi.advanceTimersByTimeAsync(30 * 60_000);
        expect(fixture.stop).not.toHaveBeenCalled();
        return { ...receipt, status: 'completed', reply: { text: 'late reply' } };
      });
      await expect(runCanvas(options(), new AbortController().signal)).resolves.toMatchObject({ ...receipt, text: 'late reply' });
      expect(fixture.send).toHaveBeenCalledOnce();
    } finally { vi.useRealTimers(); }
  });
  it('recovers one exact completed dispatch after transport failure without another model send', async () => {
    const own = { conversationId: receipt.conversationId, localMessageId };
    fixture.send.mockImplementationOnce(async (_client, input) => { input.onDispatch(own); throw new Error('lost ACK'); });
    fixture.read.mockResolvedValueOnce({ root: { user_type: 1, message_id: receipt.runId, local_message_id: localMessageId, text: options().prompt },
      result: { ...receipt, status: 'completed', reply: { text: 'recovered answer' }, tasks: { total: 0 } }, messages: [], nodes: [] });
    const received = vi.fn();
    await expect(runCanvas({ ...options(), conversationId: receipt.conversationId }, new AbortController().signal, received)).resolves.toMatchObject({ ...receipt, text: 'recovered answer' });
    expect(fixture.send).toHaveBeenCalledOnce(); expect(fixture.read).toHaveBeenCalledOnce(); expect(fixture.stop).not.toHaveBeenCalled();
    expect(fixture.read.mock.calls[0][2]).toMatchObject({ localMessageId });
    expect(fixture.read.mock.calls[0][2]).not.toHaveProperty('runId');
    expect(received).toHaveBeenCalledWith(expect.objectContaining({ ...receipt, localMessageId }));
  });
  it.each(['account', 'cancel'])('does not reclaim a completed result after %s changes during lookup', async condition => {
    const controller = new AbortController();
    fixture.send.mockImplementationOnce(async (_client, input) => { input.onDispatch({ conversationId: receipt.conversationId, localMessageId }); throw new Error('lost ACK'); });
    fixture.read.mockImplementationOnce(async () => {
      if (condition === 'account') fixture.account = 'changed-account'; else controller.abort();
      return { root: { user_type: 1, message_id: receipt.runId, local_message_id: localMessageId, text: options().prompt },
        result: { ...receipt, status: 'completed', reply: { text: 'MUST_NOT_RETURN' } }, messages: [], nodes: [] };
    });
    await expect(runCanvas({ ...options(), conversationId: receipt.conversationId }, controller.signal)).rejects.toThrow();
    expect(fixture.send).toHaveBeenCalledOnce();
  });
  it('keeps BOT requests fresh even if an unexpected caller passes a conversation ID', async () => {
    await run({ ...options(), conversationId: receipt.conversationId }, new AbortController().signal);
    expect(fixture.send.mock.calls[0][1]).toMatchObject({ conversationId: null, mode: 'chat', taskContext: { runtime: 'cloud', projectId: '' } });
    expect(fixture.switchModel).not.toHaveBeenCalled();
  });
  it('resumes only the supplied isolated chat and applies the selected model before sending', async () => {
    const onReceipt = vi.fn();
    await runCanvas({ ...options(), conversationId: receipt.conversationId }, new AbortController().signal, onReceipt);
    expect(fixture.switchModel).toHaveBeenCalledWith(expect.anything(), receipt.conversationId, 'chosen-model', undefined, 'chat');
    expect(fixture.switchModel.mock.invocationCallOrder[0]).toBeLessThan(fixture.send.mock.invocationCallOrder[0]);
    expect(fixture.send.mock.calls[0][1]).toMatchObject({ conversationId: receipt.conversationId, mode: 'chat', taskContext: { runtime: 'cloud' } });
    expect(onReceipt.mock.calls[0][0]).toMatchObject({ phase: 'submitting', conversationId: receipt.conversationId });
  });

  it('checks the saved Chat mode without sending the automatic Work model key', async () => {
    await runCanvas({ ...options(), conversationId: receipt.conversationId, model: { key: '9', ndt: 9, provider: '' } }, new AbortController().signal);
    expect(fixture.switchModel).not.toHaveBeenCalled();
    expect(fixture.metadata.mock.calls[0][4]).toMatchObject({
      conversation_id: [receipt.conversationId], option: { recent_message_count_per_conv: 0 },
    });
    expect(fixture.send).toHaveBeenCalledOnce();
  });
  it.each(['{"mode_id":"3","agent_mode_last_used":"2"}', undefined])('does not send on an unverified model switch (%s)', async extra => {
    fixture.metadata.mockResolvedValueOnce({ batch_get_conv_info_downlink_body: {
      conversation_info_list: [{ conversation_id: receipt.conversationId, extra }],
    } });
    const checkpoint = vi.fn();
    await expect(runCanvas({ ...options(), conversationId: receipt.conversationId }, new AbortController().signal, checkpoint))
      .rejects.toThrow('本条消息未发送');
    expect(fixture.switchModel).toHaveBeenCalledOnce();
    expect(fixture.send).not.toHaveBeenCalled();
    expect(fixture.stop).not.toHaveBeenCalled();
    expect(checkpoint).not.toHaveBeenCalled();
  });
  it('reports unknown submission before a lost ACK without claiming cancellation', async () => {
    fixture.send.mockImplementationOnce(async (_client, input) => { input.onDispatch(); throw new Error('lost ACK'); });
    const received = vi.fn();
    await expect(runCanvas(options(), new AbortController().signal, received)).rejects.toMatchObject({ message: 'lost ACK' });
    expect(received).toHaveBeenCalledWith(expect.objectContaining({ phase: 'submitting' }));
    expect(fixture.stop).not.toHaveBeenCalled();
  });
  it('rejects changed accounts before changing models or sending requests', async () => {
    fixture.account = 'another-account';
    await expect(runCanvas({ ...options(), conversationId: receipt.conversationId }, new AbortController().signal)).rejects.toThrow('账号已变化');
    expect(fixture.send).not.toHaveBeenCalled(); expect(fixture.switchModel).not.toHaveBeenCalled();
  });
  it('rejects a media job queued under a different account before looking up its project chat', async () => {
    const queued = { ...options(), kind: 'image', expectedAccount: options().account, previousTurn: { ...receipt, localMessageId } };
    fixture.account = 'another-account';
    await expect(runMedia(queued, new AbortController().signal)).rejects.toThrow('账号已切换');
    expect(fixture.read).not.toHaveBeenCalled();
    expect(fixture.send).not.toHaveBeenCalled();
  });
  it('rejects a foreign receipt before persisting or cancelling its conversation', async () => {
    const foreign={conversationId:'999999999999999',runId:'888888888888888'};
    fixture.send.mockImplementationOnce(async (_client,input)=>{input.onDispatch({localMessageId});input.onReceipt(foreign);return foreign;});
    const received=vi.fn();
    await expect(runCanvas({...options(),conversationId:receipt.conversationId},new AbortController().signal,received)).rejects.toThrow('不匹配');
    expect(fixture.stop).not.toHaveBeenCalled();expect(fixture.read).not.toHaveBeenCalled();
    expect(received.mock.calls.some(([value])=>value.conversationId===foreign.conversationId)).toBe(false);
    expect(fixture.send).toHaveBeenCalledOnce();
  });
  it.each([undefined,receipt.conversationId])('keeps an accepted receipt when a later foreign receipt arrives (initial binding %s)',async conversationId=>{
    const foreign={conversationId:'999999999999999',runId:'888888888888888'};
    fixture.send.mockImplementationOnce(async (_client,input)=>{input.onDispatch({localMessageId});input.onReceipt(receipt);input.onReceipt(foreign);return foreign;});
    const received=vi.fn();
    const error=await runCanvas({...options(),conversationId},new AbortController().signal,received).catch(error=>error);
    expect(error).toBeInstanceOf(Error);expect(error.message).toContain('不匹配');
    expect(error.doubaoStopped).not.toBe(true);
    expect(fixture.stop).toHaveBeenCalledOnce();
    expect(fixture.stop.mock.calls[0][1]).toBe(receipt.conversationId);
    expect(fixture.stop.mock.calls[0][2].runId).toBe(receipt.runId);
    expect(fixture.read).not.toHaveBeenCalled();
    expect(received.mock.calls.some(([value])=>value.conversationId===foreign.conversationId)).toBe(false);
  });
  it('allows a new run ID within the same bound conversation',async()=>{
    const next={...receipt,runId:'777777777777777'};
    fixture.send.mockImplementationOnce(async (_client,input)=>{input.onDispatch({localMessageId});input.onReceipt(receipt);input.onReceipt(next);return next;});
    fixture.wait.mockResolvedValueOnce({...next,status:'completed',reply:{text:'next run'}});
    await expect(runCanvas({...options(),conversationId:receipt.conversationId},new AbortController().signal)).resolves.toMatchObject({...next,text:'next run'});
    expect(fixture.stop).not.toHaveBeenCalled();
  });
  it('awaits server-confirmed cancellation of only this request and marks safe recovery', async () => {
    const controller = new AbortController(); let entered;
    const waiting = new Promise(resolve => { entered = resolve; });
    fixture.wait.mockImplementation(async (_client, _id, { signal }) => { entered(); return new Promise((_resolve, reject) => signal.addEventListener('abort', () => reject(new Error('stopped')), { once: true })); });
    const pending = runCanvas(options(), controller.signal);
    await waiting; controller.abort();
    await expect(pending).rejects.toMatchObject({ message: 'stopped', doubaoStopped: true });
    expect(fixture.stop).toHaveBeenCalledOnce();
    expect(fixture.stop.mock.calls[0][1]).toBe(receipt.conversationId);
    expect(fixture.stop.mock.calls[0][2].runId).toBe(receipt.runId);
  });
  it('does not claim stop success if the server refuses it, and still cancels after host callback failure', async () => {
    fixture.stop.mockResolvedValueOnce({ stopped: false });
    fixture.wait.mockRejectedValueOnce(new Error('transport failed'));
    await expect(runCanvas(options(), new AbortController().signal)).rejects.toThrow('未确认停止');
    fixture.send.mockImplementationOnce(async (_client, input) => { try { input.onReceipt(receipt); } catch (error) { error.receipt = receipt; throw error; } });
    await expect(runCanvas(options(), new AbortController().signal, () => { throw new Error('storage failed'); })).rejects.toMatchObject({ message: 'storage failed', doubaoStopped: true });
    expect(fixture.stop).toHaveBeenCalledTimes(2);
  });
});
