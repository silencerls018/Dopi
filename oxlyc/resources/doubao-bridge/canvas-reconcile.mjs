import { readTurn, messageText } from './upstream/turns.mjs';
import { hasNativeActions } from './native-actions.mjs';

// One exact read, never a resend and never "latest conversation turn" fallback.
// The caller verifies the live account and cancellation before/after this lookup.
export async function readCanvasDispatchReply(client, { conversationId, localMessageId, runId, prompt, deadline }) {
  if (!/^\d{1,40}$/.test(conversationId || '') || !/^[a-f0-9-]{36}$/i.test(localMessageId || '')) return null;
  const snapshot = await readTurn(client, conversationId, { localMessageId, deadline });
  const root = snapshot.root, result = snapshot.result;
  if (!root || root.user_type !== 1 || root.local_message_id !== localMessageId
    || result.conversationId !== conversationId || result.runId !== String(root.message_id)
    || runId && result.runId !== runId || messageText(root) !== prompt.trim()) return null;
  const receipt = { conversationId, localMessageId, runId: result.runId };
  if (result.status !== 'completed' || typeof result.reply?.text !== 'string' || !result.reply.text.trim()) return { receipt, reply: null };
  if (result.tasks?.total || result.artifacts?.length || result.pending?.length || hasNativeActions(snapshot)) return { receipt, reply: null };
  return { receipt, reply: { text: result.reply.text, conversationId, runId: result.runId } };
}
