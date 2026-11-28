import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, expect, it } from 'vitest';
import { parse } from 'yaml';
import { ensureProjectBotMemory, nativeBotMemoryConfig } from './projectBotMemory';

const roots: string[] = [];
afterEach(() => { for (const root of roots.splice(0)) fs.rmSync(root, { recursive: true, force: true }); });

it('connects native recall on both surfaces while retaining defaults and unrelated policy', () => {
  const text = '# user settings\nmodel: user-model\nplatform_toolsets:\n  cli: [skills, file]\n  api_server: [wiki, memory]\nagent:\n  disabled_toolsets: [code_execution, session_search, memory]\nmemory:\n  memory_enabled: false\n  write_approval: true\n  memory_char_limit: 8000\n';
  const next = nativeBotMemoryConfig(text);
  expect(parse(next)).toEqual({ model: 'user-model', platform_toolsets: {
    cli: ['skills', 'file', 'memory', 'session_search'], api_server: ['wiki', 'memory', 'session_search'],
  }, agent: { disabled_toolsets: ['code_execution'] }, memory: { memory_enabled: true, user_profile_enabled: true, write_approval: true, memory_char_limit: 8000 } });
  expect(next).toContain('# user settings');
  expect(nativeBotMemoryConfig(next)).toBe(next);
  expect(parse(nativeBotMemoryConfig('model: native-defaults\n')).platform_toolsets).toBeUndefined();
});

it('backs up only changed configuration, leaving history, memories and other projects byte-identical', () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'oxlyc-native-memory-')); roots.push(root);
  const home = path.join(root, 'a/profiles/director'), other = path.join(root, 'b/profiles/director');
  const original = 'model: keep\nplatform_toolsets:\n  cli: [skills]\n';
  const protectedFiles: [string, Buffer][] = [];
  for (const dir of [home, other]) {
    fs.mkdirSync(path.join(dir, 'memories'), { recursive: true });
    fs.writeFileSync(path.join(dir, 'config.yaml'), original);
    for (const [name, value] of [['state.db', 'native history'], ['state.db-wal', 'uncheckpointed history'], ['memories/MEMORY.md', '项目独立记忆'], ['memories/USER.md', '用户偏好']]) {
      const file = path.join(dir, name); fs.writeFileSync(file, value); protectedFiles.push([file, fs.readFileSync(file)]);
    }
  }
  ensureProjectBotMemory(home);
  ensureProjectBotMemory(home);
  for (const [file, before] of protectedFiles) expect(fs.readFileSync(file)).toEqual(before);
  expect(fs.readFileSync(path.join(other, 'config.yaml'), 'utf8')).toBe(original);
  const backups = fs.readdirSync(path.join(home, 'backups/native-memory-v1'));
  expect(backups).toHaveLength(1);
  expect(fs.readFileSync(path.join(home, 'backups/native-memory-v1', backups[0]), 'utf8')).toBe(original);
  expect(() => nativeBotMemoryConfig('platform_toolsets:\n  cli: {broken: true}\n')).toThrow('原配置已保留');
});
