import { beforeEach, describe, expect, it, vi } from 'vitest';
const lookup = vi.hoisted(() => vi.fn());
vi.mock('../resources/doubao-bridge/upstream/turns.mjs', async importOriginal => ({ ...(await importOriginal()), readTurn: lookup }));
import { readCanvasDispatchReply } from '../resources/doubao-bridge/canvas-reconcile.mjs';
const input = { conversationId: '123456789012345', localMessageId: '2e6472c7-7e2a-4153-abab-1c8b4b492c21', runId: '234567890123456', prompt: 'original submitted prompt', deadline: Date.now() + 10000 };
function snapshot() {
  return { root: { user_type: 1, message_id: input.runId, local_message_id: input.localMessageId,
    content_block: [{ content: { text_block: { text: input.prompt } } }] },
  result: { conversationId: input.conversationId, runId: input.runId, status: 'completed', reply: { text: 'REAL_REPLY' }, tasks: { total: 0 }, artifacts: [], pending: [] }, messages: [], nodes: [] };
}
beforeEach(() => { lookup.mockReset(); lookup.mockResolvedValue(snapshot()); });
describe('exact read-only Doubao dispatch reconciliation', () => {
  it('uses only the original local request ID and returns a verified complete reply', async () => {
    expect(await readCanvasDispatchReply({}, input)).toMatchObject({ receipt: { localMessageId: input.localMessageId }, reply: { text: 'REAL_REPLY', runId: input.runId } });
    expect(lookup).toHaveBeenCalledWith({}, input.conversationId, { localMessageId: input.localMessageId, deadline: input.deadline });
    expect(lookup).toHaveBeenCalledOnce();
  });
  it.each(['localMessageId', 'conversationId', 'runId', 'prompt', 'user_type'])('rejects a mismatched %s instead of accepting another result', async kind => {
    const value = snapshot();
    if (kind === 'localMessageId') value.root.local_message_id = 'other';
    if (kind === 'conversationId') value.result.conversationId = 'other';
    if (kind === 'runId') value.result.runId = 'other';
    if (kind === 'prompt') value.root.content_block[0].content.text_block.text = 'another prompt';
    if (kind === 'user_type') value.root.user_type = 2;
    lookup.mockResolvedValue(value);
    expect(await readCanvasDispatchReply({}, input)).toBeNull();
  });
  it.each(['running', 'cancelled', 'failed', 'waiting_input'])('does not return a %s reply as success', async status => {
    const value = snapshot(); value.result.status = status; lookup.mockResolvedValue(value);
    expect(await readCanvasDispatchReply({}, input)).toMatchObject({ receipt: { runId: input.runId }, reply: null });
  });
  it('rejects native tool execution and artifacts in a completed reply', async () => {
    const value = snapshot(); value.messages = [{ content_block: [{ content: { generic_tool_block: { tool_name: 'native' } } }] }]; lookup.mockResolvedValue(value);
    expect(await readCanvasDispatchReply({}, input)).toHaveProperty('reply', null);
    const artifact = snapshot(); artifact.result.artifacts = [{}]; lookup.mockResolvedValue(artifact);
    expect(await readCanvasDispatchReply({}, input)).toHaveProperty('reply', null);
  });
  it('never falls back to latest after a missing ID or an exact-lookup failure', async () => {
    expect(await readCanvasDispatchReply({}, { ...input, localMessageId: '' })).toBeNull(); expect(lookup).not.toHaveBeenCalled();
    lookup.mockRejectedValue(new Error('The requested turn is not in history; no other turn selected'));
    await expect(readCanvasDispatchReply({}, input)).rejects.toThrow('requested turn'); expect(lookup).toHaveBeenCalledOnce();
  });
});
