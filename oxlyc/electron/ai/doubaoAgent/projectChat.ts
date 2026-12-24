import { createHash } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { readJsonFile, writeJsonFileAtomic } from '../../jsonFile';
import { getSettingsRoot } from '../../settings/settingsRoot';

export type DoubaoMediaTurn = { conversationId: string; runId: string; localMessageId: string };
type Scope = { projectId: string; expectedAccount: string; signal: AbortSignal; referenceKeys?: readonly string[] };
const tails = new Map<string, Promise<void>>();
const root = () => path.join(getSettingsRoot(), 'doubao-media');

// This preference also works offline. No client launch, account probe or chat lookup.
export function doubaoProjectChat(enabled?: boolean): boolean {
  const file = path.join(root(), 'preferences.json');
  if (enabled !== undefined) {
    if (typeof enabled !== 'boolean') throw new Error('豆包项目对话开关参数无效。');
    writeJsonFileAtomic(file, { projectChat: enabled });
    return enabled;
  }
  if (!fs.existsSync(file)) return true;
  const prefs = readJsonFile(file) as { projectChat?: boolean } | null;
  if (typeof prefs?.projectChat !== 'boolean') throw new Error('豆包项目对话设置损坏，请重新设置。');
  return prefs.projectChat;
}

function validTurn(turn?: DoubaoMediaTurn): turn is DoubaoMediaTurn {
  return !!turn && [turn.conversationId, turn.runId].every(id => typeof id === 'string' && /^\d{1,40}$/.test(id))
    && typeof turn.localMessageId === 'string' && /^[\w-]{1,128}$/.test(turn.localMessageId);
}

function previousTurn(file: string, key: string): DoubaoMediaTurn | undefined {
  if (!fs.existsSync(file)) return;
  const record = readJsonFile(file) as { key: string; turn: DoubaoMediaTurn } | null;
  if (record?.key !== key || !validTurn(record.turn)) throw new Error('豆包项目对话记录无效，请关闭按项目复用后再生成。');
  return record.turn;
}

// The desktop main process is single-instance. Hold one queue per account and
// project until the matching result arrives. Blob downloads can run in parallel.
export async function inDoubaoProjectChat<T extends { conversationId: string; turn?: DoubaoMediaTurn }>(
  scope: Scope, send: (previous?: DoubaoMediaTurn, remember?: (turn: DoubaoMediaTurn) => void) => Promise<T>,
): Promise<T> {
  const { projectId, expectedAccount, signal } = scope;
  signal.throwIfAborted();
  if (!/^[a-f0-9]{64}$/.test(expectedAccount)) throw new Error('请重新验证豆包桌面端连接。');
  if (!projectId || projectId === 'local' || !doubaoProjectChat()) return send();
  // A project still has one queue. Doubao can silently reuse earlier uploads
  // as the base image, so only continue a chat with the same ordered inputs.
  // Even [] has a new key. Legacy chats could contain any mix of materials.
  const queue = JSON.stringify([expectedAccount, projectId]);
  const key = createHash('sha256').update(JSON.stringify([expectedAccount, projectId, scope.referenceKeys ?? []])).digest('hex');
  const file = path.join(root(), 'conversations', key + '.json');
  const previous = tails.get(queue) ?? Promise.resolve();
  const operation = previous.then(async () => {
    signal.throwIfAborted();
    let saved = false;
    // Acknowledgement and a completed download are separate events. Bind the
    // accepted turn first, and verify it against the chat before any reuse.
    const remember = (turn: DoubaoMediaTurn) => {
      if (saved || !validTurn(turn)) return;
      const { conversationId, runId, localMessageId } = turn;
      try {
        writeJsonFileAtomic(file, { key, turn: { conversationId, runId, localMessageId } });
        saved = true;
      } catch {
        // A local persistence failure must not discard an already paid result.
        console.warn('豆包项目对话未能保存，本次生成结果仍可导入。');
      }
    };
    const result = await send(previousTurn(file, key), remember);
    if (result.turn && result.turn.conversationId === result.conversationId) remember(result.turn);
    return result;
  });
  const tail = operation.then(() => {}, () => {});
  tails.set(queue, tail);
  try { return await operation; } finally { if (tails.get(queue) === tail) tails.delete(queue); }
}
