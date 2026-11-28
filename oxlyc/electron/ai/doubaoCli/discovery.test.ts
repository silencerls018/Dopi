import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, expect, it } from 'vitest';
import { findDoubaoCli } from './discovery';

let base: string;
beforeEach(() => { base = fs.mkdtempSync(path.join(os.tmpdir(), 'doubao-discovery-')); });
afterEach(() => {
  if (path.dirname(path.resolve(base)) !== path.resolve(os.tmpdir())) throw Error('Unexpected fixture root');
  fs.rmSync(base, { recursive: true, force: true });
});

it('finds the npm native payload regardless of npm prefix and ignores a same-name command on PATH', () => {
  const runtime = path.join(base, 'doubao_cli', 'app', 'current');
  const resources = path.join(runtime, 'resources', 'js_app');
  const executable = path.join(runtime, 'doubao.exe');
  fs.writeFileSync(path.join(base, 'doubao.exe'), 'unrelated executable');
  const env = { LOCALAPPDATA: base, PATH: base };
  expect(findDoubaoCli(env, base, 'win32', 'x64')).toBeNull();
  fs.mkdirSync(resources, { recursive: true });
  fs.writeFileSync(path.join(runtime, 'manifest.json'), JSON.stringify({
    schema_version: 1, entrypoint: 'doubao.exe', target: 'win-x64', version: '2.38.2',
  }));
  fs.writeFileSync(executable, 'native executable fixture', { mode: 0o700 });
  expect(findDoubaoCli(env, base, 'win32', 'x64')).toBeNull();
  fs.writeFileSync(path.join(resources, 'cli-manifest.json'), '{}');
  expect(findDoubaoCli(env, base, 'win32', 'x64')).toBe(fs.realpathSync(executable));
  expect(findDoubaoCli(env, base, 'win32', 'arm64')).toBeNull();
});
