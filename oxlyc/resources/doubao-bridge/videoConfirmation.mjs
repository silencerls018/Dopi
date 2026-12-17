import { createHash } from 'node:crypto';
import { AUTOMATIC_MODEL_PROTOCOL, sendChatCompletion } from './upstream/protocol.mjs';
import { messageBlocks, messageText, summarizeTurn } from './upstream/turns.mjs';
import { hasNativeActions } from './native-actions.mjs';
import { storedConversationMode } from './conversation-mode.mjs';
import { attachmentKey } from './mediaAttachments.mjs';

const confirmationText = '确认按以上参数生成 1 条视频。';
const hash = data => createHash('sha256').update(JSON.stringify(data)).digest('hex');
const numeric = id => /^\d{1,40}$/.test(id || '');
const order = m => BigInt(m.index_in_conv || m.message_id || 0);
const attachments = m => messageBlocks(m).flatMap(b => b.content?.attachment_block?.attachments || []);

function paused(message, reason) {
  return Object.assign(new Error(message), { code: 'DOUBAO_MEDIA_PENDING', doubaoPauseReason: reason });
}

function verifySource(snapshot, source, receipt) {
  const { root, conversation } = snapshot;
  if (storedConversationMode(conversation) !== 'chat' || (conversation.status != null && conversation.status !== 1)
      || root.status || root.local_message_id !== receipt.localMessageId || !source.stored
      || hash(attachments(root).map(attachmentKey)) !== source.proof.attachmentDigest)
    throw paused('无法核对豆包原对话、生成参数或参考素材，请查询原任务。');
}

// Only a finished recap is reviewable. Never translate a native permission,
// task card, arbitrary question or untrusted instruction into a confirmation.
export function parameterReview(snapshot, source, receipt) {
  verifySource(snapshot, source, receipt);
  const { result, conversation, root } = snapshot;
  const replyId = String(result.reply?.messageId || '');
  const reply = snapshot.messages.find(m => String(m.message_id) === replyId && !m.status);
  const raw = reply && messageText(reply);
  if (!numeric(replyId) || !raw || raw.length > 3000 || result.status !== 'completed' || result.pending?.length
      || result.tasks?.total || hasNativeActions(snapshot) || order(reply) <= order(root)
      || conversation.messages.some(m => !m.status && order(m) > order(reply))
      || snapshot.messages.some(m => !m.status && messageBlocks(m).some(b =>
        b.content?.creation_block || b.content?.rich_media_layout_block || b.content?.interaction_ask_block
        || b.content?.creation_loading_block || b.content?.task_card_block))
      || /授权|验证码|登录|密码|转账|充值|支付|购买|订阅|开通会员|调用工具|执行命令|https?:\/\/|(?:token|cookie|secret|api[_-]?key)\s*[:=]|[\u202a-\u202e\u2066-\u2069]/iu.test(raw))
    throw paused('豆包回复需要单独处理，未发送确认。请先检查原任务。', 'attention');
  const text = raw.replace(/\*\*|^#{1,6}\s*/gm, '').trim();
  const token = hash([receipt.conversationId, receipt.runId, receipt.localMessageId,
    source.proof.controls, source.proof.attachmentDigest, replyId, raw]);
  return { text, token, replyId };
}

export async function sendVideoConfirmation(client, receipt, review, options, signal) {
  if (options.confirmation || typeof options.onConfirmation !== 'function' || review.token !== options.confirmationToken)
    throw paused('豆包回复已变化，未发送确认。请重新核对。', 'parameters');
  let record;
  try {
    const ack = await sendChatCompletion(client, {
      conversationId: receipt.conversationId, mode: 'chat', model: AUTOMATIC_MODEL_PROTOCOL,
      message: confirmationText, waitForReply: false, timeoutMs: 20000,
      taskContext: { runtime: 'cloud', previousAgentParam: { runtime_type: 1 } },
      onDispatch: ({ conversationId, localMessageId }) => {
        signal.throwIfAborted();
        if (conversationId !== receipt.conversationId || !localMessageId || record) throw new Error('Invalid dispatch');
        // The host must durably record the attempt before the transport starts.
        const candidate = { localMessageId, replyId: review.replyId, token: review.token };
        options.onConfirmation(candidate);
        record = candidate;
      },
    });
    if (!record || !numeric(ack.runId) || ack.conversationId !== receipt.conversationId ||
      ack.localMessageId !== record.localMessageId || [receipt.runId, review.replyId].includes(String(ack.runId)))
      throw new Error('Unmatched confirmation receipt');
    record = { ...record, runId: String(ack.runId) };
    options.onConfirmation(record);
    return record;
  } catch {
    signal.throwIfAborted();
    if (!record) throw paused('未能连接豆包，确认尚未发送，请重新查询。');
    throw paused('暂时无法确认豆包是否收到消息，请查询原任务，不要再次发送。', 'uncertain');
  }
}

// One read of the original conversation covers both possible locations. Never
// adopt an adjacent manual reply, another node's video, an attachment or a URL.
export function confirmedTurn(snapshot, source, receipt, record, onConfirmation) {
  verifySource(snapshot, source, receipt);
  const { root, conversation } = snapshot;
  const mismatch = () => paused('未能核对确认消息的归属，请检查豆包原对话。', record.runId ? 'sent' : 'uncertain');
  const candidates = conversation.messages.filter(m => m.user_type === 1 && !m.status &&
    record.localMessageId && m.local_message_id === record.localMessageId);
  if (!candidates.length) return null;
  const question = candidates[0], runId = String(question.message_id);
  const parent = snapshot.messages.find(m => String(m.message_id) === record.replyId && !m.status);
  if (candidates.length !== 1 || !numeric(runId) || (record.runId && record.runId !== runId)
      || runId === receipt.runId || !parent || order(parent) <= order(root) || order(question) <= order(parent)
      || messageText(question) !== confirmationText || attachments(question).length
      || conversation.messages.some(m => m.user_type === 1 && !m.status && order(m) > order(root) && order(m) < order(question)))
    throw mismatch();
  const messages = conversation.messages.filter(m => m.user_type === 2 && !m.status &&
    String(m.bot_reply_message_id || m.ext?.chat_id) === runId);
  const result = summarizeTurn(receipt.conversationId, question, messages, []);
  const updated = { ...record, runId };
  if (!record.runId) onConfirmation?.(updated);
  return { messages, result, record: updated };
}
