import { expect, it } from 'vitest';
import { mergeProjectBotEnv, projectBotEnvBaseline } from './projectBotEnv';

it('preserves multiline values and duplicate assignments while refreshing an inherited key', () => {
  const original = 'KEY=old\nDUP=old\n';
  const local = 'MULTILINE="first\nKEY=inside-value\nlast"\nKEY=old\nDUP=old\nDUP=override\n';
  const next = 'KEY=new\nDUP=new\nMULTILINE=default\n';
  const merged = mergeProjectBotEnv(projectBotEnvBaseline(original), local, next, true);
  expect(merged).toBe('MULTILINE="first\nKEY=inside-value\nlast"\nKEY=new\nDUP=old\nDUP=override\n');
});

it('preserves exported or spaced local credentials during legacy migration', () => {
  const local = 'export DEEPSEEK_API_KEY = "local-key" # user override\n';
  expect(mergeProjectBotEnv('legacy-hash', local, 'DEEPSEEK_API_KEY=source-key\nNEW_KEY=new\n', true)).toBe(local + 'NEW_KEY=new\n');
  const incomplete = 'LOCAL="unterminated\n';
  expect(mergeProjectBotEnv('legacy-hash', incomplete, 'NEW_KEY=new\n', true)).toBe(incomplete);
});
