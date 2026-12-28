import { createHash } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { readJsonFile, writeJsonFileAtomic } from '../../jsonFile';
import { getSettingsRoot } from '../../settings/settingsRoot';

export type DoubaoMediaTurn = { conversationId: string; runId: string; localMessageId: string };
type Project = { projectId: string; expectedAccount: string };
type Scope = Project & { signal: AbortSignal; legacyReferenceKeys?: readonly string[] };
const tails = new Map<string, Promise<void>>();
const root = () => path.join(getSettingsRoot(), 'doubao-media');
const keyFor = (...fields: unknown[]) => createHash('sha256').update(JSON.stringify(fields)).digest('hex');
const projectKey = ({ expectedAccount, projectId }: Project) => keyFor('project', expectedAccount, projectId);
const bindingFile = (key: string) => path.join(root(), 'conversations', key + '.json');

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

function previousTurn(key: string): DoubaoMediaTurn | undefined {
  const file = bindingFile(key);
  if (!fs.existsSync(file)) return;
  const record = readJsonFile(file) as { key: string; turn: DoubaoMediaTurn } | null;
  if (record?.key !== key || !validTurn(record.turn)) throw new Error('豆包项目对话记录无效，请关闭按项目复用后再生成。');
  return record.turn;
}

// Upgrade only from deterministic account/project bindings. Prefer the former
// no-upload chat, then the exact old upload set, then the pre-split project.
// Never scan unrelated chats. The bridge still verifies the candidate first.
function legacyTurn({ expectedAccount, projectId, legacyReferenceKeys }: Scope) {
  return previousTurn(keyFor(expectedAccount, projectId, []))
    ?? (legacyReferenceKeys?.length ? previousTurn(keyFor(expectedAccount, projectId, legacyReferenceKeys)) : undefined)
    ?? previousTurn(keyFor(expectedAccount, projectId));
}

function saveTurn(key: string, { conversationId, runId, localMessageId }: DoubaoMediaTurn) {
  writeJsonFileAtomic(bindingFile(key), { key, turn: { conversationId, runId, localMessageId } });
}

// A confirmed video adds a second user message. A lost ACK can also arrive
// after the queue moved on. Only advance the exact turn still bound here.
export function advanceDoubaoProjectTurn(project: Project, previousRunId: string | undefined, turn: DoubaoMediaTurn) {
  if (!previousRunId || !validTurn(turn) || !project.projectId || project.projectId === 'local') return;
  try {
    if (!doubaoProjectChat()) return;
    const key = projectKey(project);
    const current = previousTurn(key);
    if (current?.conversationId === turn.conversationId && current.runId === previousRunId) saveTurn(key, turn);
  } catch {
    // The job's own checkpoint remains authoritative for result retrieval.
    console.warn('豆包项目对话未能更新，本次生成结果仍可导入。');
  }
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
  // Uploads belong to a request. Both the queue and its persisted chat
  // belong to the account and project, independent of media type or files.
  const key = projectKey(scope);
  const previous = tails.get(key) ?? Promise.resolve();
  const operation = previous.then(async () => {
    signal.throwIfAborted();
    let saved = false;
    // Acknowledgement and a completed download are separate events. Bind the
    // accepted turn first, and verify it against the chat before any reuse.
    const remember = (turn: DoubaoMediaTurn) => {
      if (saved || !validTurn(turn)) return;
      try {
        saveTurn(key, turn);
        saved = true;
      } catch {
        // A local persistence failure must not discard an already paid result.
        console.warn('豆包项目对话未能保存，本次生成结果仍可导入。');
      }
    };
    const result = await send(previousTurn(key) ?? legacyTurn(scope), remember);
    if (result.turn && result.turn.conversationId === result.conversationId) remember(result.turn);
    return result;
  });
  const tail = operation.then(() => {}, () => {});
  tails.set(key, tail);
  try { return await operation; } finally { if (tails.get(key) === tail) tails.delete(key); }
}
