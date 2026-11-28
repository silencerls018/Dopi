import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, expect, it } from 'vitest';
import { withCreationBotInput } from './creationBotInput';

let root: string;
beforeEach(() => { root = fs.mkdtempSync(path.join(os.tmpdir(), 'creation-bot-input-')); });
afterEach(() => { fs.rmSync(root, { recursive: true, force: true }); });
it('archives the exact page before native submission and preserves each revision', () => {
  const first = '第一场\r\n她说：“别走。”\r\n◆拆分口';
  const prompt = withCreationBotInput(root, 'same-bot-session', '走流程，不用美术', { label: '第一场', text: first });
  expect(prompt.startsWith('走流程，不用美术\n\n--- Attached Context ---\n')).toBe(true);
  const relative = prompt.match(/\.oxlyc\/crew-inputs\/[a-f0-9]+\.txt/)![0];
  expect(fs.readFileSync(path.join(root, relative), 'utf8')).toBe(first);
  withCreationBotInput(root, 'same-bot-session', '修订', { label: '第一场', text: first + '\n他停下。' });
  withCreationBotInput(root, 'same-bot-session', '重读', { label: '第一场', text: first });
  expect(fs.readdirSync(path.join(root, '.oxlyc/crew-inputs'))).toHaveLength(2);
  expect(fs.readFileSync(path.join(root, relative), 'utf8')).toBe(first);
});
it('keeps ordinary BOT prompts unchanged and never invents an empty source', () => {
  expect(withCreationBotInput(root, 's', '你好', undefined)).toBe('你好');
  expect(withCreationBotInput(root, 's', '你好', { label: '全文', text: '' })).toBe('你好');
  expect(fs.readdirSync(root)).toEqual([]);
});
it('rejects invalid context before writing and bounds historical context', () => {
  for (const input of [null, {}, { label: 'a', text: 3 }, { label: 'a', text: 'b', history: 'x'.repeat(200001) }]) {
    expect(() => withCreationBotInput(root, 's', '任务', input)).toThrow('消息尚未发送');
  }
  expect(fs.readdirSync(root)).toEqual([]);
});
