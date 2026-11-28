type Row = Record<string, unknown>;
export type BotAgentReply = { target: string | null; processId: string; deliveryId: string; text: string; failed: boolean };
export type BotReplyDisplay = { replies: BotAgentReply[]; retainProcessLog: boolean };
const record = (value: unknown): Row => value && typeof value === 'object' && !Array.isArray(value) ? value as Row : {};
const text = (row: Row) => typeof (row.content ?? row.text) === 'string' ? String(row.content ?? row.text) : '';

function isBotDelivery(header: string): boolean {
  const command = /^Command: (?:(?:"([^"]+)"|'([^']+)'|(\S+)))\s+(?:(?:"([^"]+)"|'([^']+)'|(\S+)))\s+--run-delivery(?:\s|$)/m.exec(header);
  return Boolean(command && /(?:^|[/\\])python(?:\d+(?:\.\d+)*)?(?:\.exe)?$/i.test(command[1] || command[2] || command[3])
    && /(?:^|[/\\])bot_mode_dm\.py$/.test(command[4] || command[5] || command[6]));
}

function completions(row: Row): { processId: string; output: string; failed: boolean; botDelivery: boolean }[] {
  if (row.role !== 'user' || row.display_kind !== 'process_complete') return [];
  const source = text(row);
  if (!source.startsWith('[IMPORTANT: Background process ')) return [];
  return source.split(/\n\n(?=\[IMPORTANT: Background process )/).flatMap(block => {
    const match = /^\[IMPORTANT: Background process (proc_[a-zA-Z0-9]+) [^\n]+\(exit code (-?\d+)(?:, SIGTERM)?\)\.\n[\s\S]*?\nOutput:\n([\s\S]*)\]$/.exec(block);
    return match ? [{ processId: match[1], output: match[3].trim(), failed: match[2] !== '0',
      botDelivery: isBotDelivery(block.slice(0, block.indexOf('\nOutput:\n'))) }] : [];
  });
}

function withUnverifiedReplies(messages: unknown[], verified: Record<string, BotReplyDisplay>): Record<string, BotReplyDisplay> {
  const result = { ...verified };
  for (const value of messages) {
    const row = record(value), id = row.row_id ?? row.id;
    if (!Number.isSafeInteger(id) || Number(id) <= 0) continue;
    const blocks = completions(row);
    const known = verified[String(id)]?.replies || [];
    const replies = blocks.flatMap(block => {
      const reply = known.find(item => item.processId === block.processId);
      return reply ? [reply] : block.botDelivery ? [{ target: null, processId: block.processId,
        deliveryId: `unverified-${block.processId}`, text: block.output, failed: block.failed }] : [];
    });
    const envelopeCount = text(row).split('[IMPORTANT: Background process ').length - 1;
    if (replies.length) result[String(id)] = { replies, retainProcessLog: replies.length !== blocks.length || envelopeCount !== blocks.length };
  }
  return result;
}

/** Read-side projection; the durable transcript and model context stay untouched. */
export function projectBotAgentReplies(messages: unknown[], receipts: unknown[]): Record<string, BotReplyDisplay> {
  const deliveries = new Map<string, { target: string; deliveryId: string } | null>();
  for (const value of receipts) {
    const row = record(value);
    if (row.role !== 'tool' || (row.tool_name ?? row.name) !== 'message_agent') continue;
    let ack: Row;
    try { ack = record(JSON.parse(text(row))); } catch { continue; }
    if (ack.status !== 'queued' || typeof ack.process_id !== 'string' || !/^proc_[a-zA-Z0-9]+$/.test(ack.process_id)
      || typeof ack.delivery_id !== 'string' || !ack.delivery_id || typeof ack.to !== 'string'
      || !/^@[a-zA-Z0-9][a-zA-Z0-9_/@.-]{0,190}$/.test(ack.to)) continue;
    const next = { target: ack.to.slice(1), deliveryId: ack.delivery_id };
    const prior = deliveries.get(ack.process_id);
    deliveries.set(ack.process_id, prior === null || (prior && (prior.target !== next.target || prior.deliveryId !== next.deliveryId)) ? null : next);
  }
  const result: Record<string, BotReplyDisplay> = {};
  for (const value of messages) {
    const row = record(value), id = row.row_id ?? row.id;
    if (!Number.isSafeInteger(id) || Number(id) <= 0) continue;
    const blocks = completions(row);
    const replies = blocks.flatMap(block => {
      const delivery = deliveries.get(block.processId);
      return delivery ? [{ ...delivery, processId: block.processId, text: block.output, failed: block.failed }] : [];
    });
    const envelopeCount = text(row).split('[IMPORTANT: Background process ').length - 1;
    if (replies.length) result[String(id)] = { replies, retainProcessLog: replies.length !== blocks.length || envelopeCount !== blocks.length };
  }
  return result;
}

/** session.resume omits tool result bodies; correlate native dispatch receipts
 * through Hermes' read-only history API, within the already verified session. */
export async function withBotAgentReplies(snapshot: Row, profile: string, stored: string,
  api: (request: { path: string; timeoutMs?: number }) => Promise<unknown>): Promise<Row> {
  const messages = Array.isArray(snapshot.messages) ? snapshot.messages : [];
  const wanted = new Set(messages.flatMap(value => completions(record(value)).filter(block => block.botDelivery).map(block => block.processId)));
  if (!wanted.size) return snapshot;
  const receipts: unknown[] = [];
  try {
    for (let offset = 0; offset < 2000; offset += 500) {
      const query = new URLSearchParams({ profile, limit: '500', order: 'latest', offset: String(offset), inline_images: 'false' });
      const page = record(await api({ path: `/api/sessions/${encodeURIComponent(stored)}/messages?${query}`, timeoutMs: 15_000 }));
      const expected = new Set([stored, snapshot.stored_session_id].filter(value => typeof value === 'string'));
      if (typeof page.session_id !== 'string' || !expected.has(page.session_id) || (page.profile && page.profile !== profile)) throw new Error('岗位回复历史归属不匹配');
      const rows = Array.isArray(page.messages) ? page.messages : [];
      receipts.push(...rows);
      const found = projectBotAgentReplies(messages, receipts);
      const matched = new Set(Object.values(found).flatMap(display => display.replies.map(reply => reply.processId)));
      if ([...wanted].every(id => matched.has(id)) || rows.length < 500) return { ...snapshot, oxlyc_agent_replies: withUnverifiedReplies(messages, found) };
    }
    return { ...snapshot, oxlyc_agent_replies: withUnverifiedReplies(messages, projectBotAgentReplies(messages, receipts)) };
  } catch {
    return { ...snapshot, oxlyc_agent_replies: withUnverifiedReplies(messages, {}),
      oxlyc_agent_reply_error: '岗位回复来源暂时未能读取，请重新读取会话。' };
  }
}
