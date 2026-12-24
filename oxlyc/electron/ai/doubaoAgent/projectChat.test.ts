import { createHash } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { doubaoProjectChat, inDoubaoProjectChat, type DoubaoMediaTurn } from './projectChat';

vi.mock('electron', () => ({ app: {} }));
const scope = (projectId = 'project-a', expectedAccount = 'a'.repeat(64)) =>
  ({ projectId, expectedAccount, signal: new AbortController().signal });
const completed = (conversationId: string, runId = '11') => ({
  conversationId, turn: { conversationId, runId, localMessageId: 'local-' + runId }, url: 'secret-signed-url',
});
let root: string;
beforeEach(() => {
  root = fs.mkdtempSync(path.join(os.tmpdir(), 'doubao-chat-'));
  vi.stubEnv('OXLYC_SETTINGS_DIR', root);
});
afterEach(() => {
  vi.unstubAllEnvs();
  fs.rmSync(root, { recursive: true, force: true });
});

it('keeps the same project conversation across switches and restarts, scoped to the account', async () => {
  expect(doubaoProjectChat()).toBe(true);
  for (const [target, id] of [[scope(), '100'], [scope('project-b'), '200'], [scope('project-a', 'b'.repeat(64)), '300']] as const) {
    await inDoubaoProjectChat(target, async previous => {
      expect(previous).toBeUndefined();
      return completed(id);
    });
  }
  const dir = path.join(root, 'doubao-media', 'conversations');
  const records = fs.readdirSync(dir).map(name => fs.readFileSync(path.join(dir, name), 'utf8'));
  expect(records).toHaveLength(3);
  expect(records.join('')).not.toMatch(/project-a|project-b|a{64}|b{64}|secret-signed-url/);
  vi.resetModules();
  const restarted = await import('./projectChat');
  await restarted.inDoubaoProjectChat(scope(), async previous => {
    expect(previous).toEqual(completed('100').turn);
    return completed('100', '12');
  });
});

it('leaves legacy chats untouched and reuses only the exact ordered reference set after restart', async () => {
  const { projectId, expectedAccount } = scope();
  const folder = path.join(root, 'doubao-media', 'conversations');
  fs.mkdirSync(folder, { recursive: true });
  const key = createHash('sha256').update(JSON.stringify([expectedAccount, projectId])).digest('hex');
  const legacy = path.join(folder, key + '.json');
  const content = JSON.stringify({ key, turn: completed('999').turn });
  fs.writeFileSync(legacy, content);
  const a = 'image:' + 'b'.repeat(64), b = 'image:' + 'c'.repeat(64);
  const sets = [[], [a], [b], [a, b], [b, a], [a, a], [a, 'video:' + 'c'.repeat(64)], [a, 'audio:' + 'c'.repeat(64)]];
  for (const [i, referenceKeys] of sets.entries()) {
    await inDoubaoProjectChat({ ...scope(), referenceKeys }, async previous => {
      expect(previous).toBeUndefined();
      return completed(String(100 + i));
    });
  }
  vi.resetModules();
  const restarted = await import('./projectChat');
  for (const [i, referenceKeys] of sets.entries()) {
    await restarted.inDoubaoProjectChat({ ...scope(), referenceKeys }, async previous => {
      expect(previous).toEqual(completed(String(100 + i)).turn);
      return completed(String(100 + i), '12');
    });
  }
  expect(fs.readFileSync(legacy, 'utf8')).toBe(content);
  const stored = fs.readdirSync(folder).map(name => fs.readFileSync(path.join(folder, name), 'utf8')).join('');
  expect(stored).not.toMatch(/image:|audio:|video:|b{64}|c{64}/);
});

it('serializes tasks inside one project, but allows other projects to run concurrently', async () => {
  const events: string[] = [];
  let release!: () => void;
  const gate = new Promise<void>(resolve => { release = resolve; });
  const first = inDoubaoProjectChat(scope(), async () => {
    events.push('image');
    await gate;
    return completed('100');
  });
  const second = inDoubaoProjectChat(scope(), async previous => {
    events.push('video');
    expect(previous).toEqual(completed('100').turn);
    return completed('100', '12');
  });
  const third = inDoubaoProjectChat({ ...scope(), referenceKeys: ['image:' + 'd'.repeat(64)] }, async previous => {
    events.push('edit');
    expect(previous).toBeUndefined();
    return completed('200', '13');
  });
  await inDoubaoProjectChat(scope('project-b'), async () => { events.push('other'); return completed('200'); });
  expect(events).toEqual(['image', 'other']);
  release();
  await Promise.all([first, second, third]);
  expect(events).toEqual(['image', 'other', 'video', 'edit']);
});

it('never repeats failed work and skips an aborted waiting turn without losing the last verified binding', async () => {
  await inDoubaoProjectChat(scope(), async () => completed('100'));
  const failed = vi.fn(async () => { throw new Error('lost acknowledgement'); });
  const controller = new AbortController();
  const cancelled = vi.fn(async () => completed('200'));
  const failure = inDoubaoProjectChat(scope(), failed);
  const abort = inDoubaoProjectChat({ ...scope(), signal: controller.signal }, cancelled);
  controller.abort();
  const result = inDoubaoProjectChat(scope(), async previous => {
    expect(previous).toEqual(completed('100').turn);
    return completed('100', '13');
  });
  await Promise.all([expect(failure).rejects.toThrow('lost acknowledgement'),
    expect(abort).rejects.toMatchObject({ name: 'AbortError' }), result]);
  expect(failed).toHaveBeenCalledTimes(1);
  expect(cancelled).not.toHaveBeenCalled();
});

it('remembers only accepted identifiers on failure and respects the project, account and switch on restart', async () => {
  const accepted = completed('100', '15').turn;
  await expect(inDoubaoProjectChat(scope(), async (_, remember) => {
    remember?.({ ...accepted, prompt: 'private-prompt' } as DoubaoMediaTurn);
    throw new Error('failed after acceptance');
  })).rejects.toThrow('failed after acceptance');
  const dir = path.join(root, 'doubao-media', 'conversations');
  const record = JSON.parse(fs.readFileSync(path.join(dir, fs.readdirSync(dir)[0]), 'utf8'));
  expect(record.turn).toEqual(accepted);
  vi.resetModules();
  const restarted = await import('./projectChat');
  for (const target of [scope('project-b'), scope('project-a', 'b'.repeat(64))]) {
    await restarted.inDoubaoProjectChat(target, async previous => {
      expect(previous).toBeUndefined();
      return completed('200');
    });
  }
  restarted.doubaoProjectChat(false);
  await restarted.inDoubaoProjectChat(scope(), async (previous, remember) => {
    expect(previous).toBeUndefined();
    expect(remember).toBeUndefined();
    return completed('300');
  });
  restarted.doubaoProjectChat(true);
  await restarted.inDoubaoProjectChat(scope(), async previous => {
    expect(previous).toEqual(accepted);
    return completed('100', '16');
  });
});

it('supports independent turns without rebinding the project chat', async () => {
  await inDoubaoProjectChat(scope(), async () => completed('100'));
  expect(doubaoProjectChat(false)).toBe(false);
  expect(doubaoProjectChat()).toBe(false);
  const isolated = async (previous?: DoubaoMediaTurn) => {
    expect(previous).toBeUndefined();
    return completed('500');
  };
  await inDoubaoProjectChat(scope(), isolated);
  expect(doubaoProjectChat(true)).toBe(true);
  await inDoubaoProjectChat(scope('local'), isolated);
  await inDoubaoProjectChat(scope(), async previous => {
    expect(previous).toEqual(completed('100').turn);
    return completed('100', '12');
  });
  expect(() => doubaoProjectChat('yes' as unknown as boolean)).toThrow('参数无效');
});
