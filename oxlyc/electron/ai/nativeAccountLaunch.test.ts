import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { EventEmitter } from 'node:events';
import { PassThrough } from 'node:stream';
import { spawn } from 'node:child_process';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { writeProxyPrefs } from '../proxySettings';
import { setNativeAccountNetwork } from './nativeAccountNetwork';
import { checkWorkBuddyLogin } from './workbuddyAgent/workerLaunch';
import { checkAntigravityLogin } from './antigravityAgent/workerLaunch';
import { launchNativeMedia } from './nativeMedia/launch';

vi.mock('node:child_process', async importOriginal => ({ ...await importOriginal<typeof import('node:child_process')>(), spawn: vi.fn() }));
vi.mock('./nativeMedia/inventory', () => ({ mediaEntry: async () => ({ hostExe: 'native-fixture', runtimeScript: 'runtime.js', installDir: '.' }) }));
let root: string;
const entry = { hostExe: 'native-fixture', runtimeScript: 'runtime.js', installDir: '.' };
function fakeChild() {
  const child = Object.assign(new EventEmitter(), {
    stdin: new PassThrough(), stdout: new PassThrough(), stderr: new PassThrough(), exitCode: null, signalCode: null,
    kill: vi.fn(() => { child.emit('close', 1); return true; }),
  });
  return child;
}
beforeEach(() => {
  root = fs.mkdtempSync(path.join(os.tmpdir(), 'oxlyc-network-launch-'));
  vi.stubEnv('OXLYC_SETTINGS_DIR', root); vi.stubEnv('HTTPS_PROXY', 'http://stale.test:1234');
  writeProxyPrefs({ mode: 'custom', customUrl: '127.0.0.1:8765' });
  vi.mocked(spawn).mockReset();
  vi.mocked(spawn).mockImplementation(() => fakeChild() as never);
});
afterEach(() => {
  vi.unstubAllEnvs();
  if (path.dirname(root) !== path.resolve(os.tmpdir())) throw new Error('Unexpected test root');
  fs.rmSync(root, { recursive: true, force: true });
});
function lastEnv(): NodeJS.ProcessEnv { return (vi.mocked(spawn).mock.calls.at(-1)?.[2] as { env: NodeJS.ProcessEnv }).env; }
describe('native launch boundaries use the account route', () => {
  it.each(['qoder', 'workbuddy', 'antigravity'] as const)('%s media starts with the selected route, independently of text enablement', async provider => {
    for (const follows of [false, true]) {
      setNativeAccountNetwork(provider, follows);
      await launchNativeMedia({ provider, kind: 'image', workDir: root, model: 'default', references: [] });
      expect(lastEnv().HTTPS_PROXY).toBe(follows ? 'http://127.0.0.1:8765' : undefined);
      expect(lastEnv().NO_PROXY === '*').toBe(!follows);
    }
  });
  it('does not spawn when a media task is cancelled during discovery', async () => {
    const controller = new AbortController();
    const launch = launchNativeMedia({ provider: 'qoder', kind: 'image', workDir: root, model: 'default', references: [], signal: controller.signal });
    controller.abort();
    await expect(launch).rejects.toThrow('已取消');
    expect(spawn).not.toHaveBeenCalled();
  });
  it.each(['workbuddy', 'antigravity'] as const)('%s account detection uses the same route and does not require a successful login to change it', async provider => {
    for (const follows of [false, true]) {
      setNativeAccountNetwork(provider, follows);
      const pending = provider === 'workbuddy' ? checkWorkBuddyLogin(entry, 1000) : checkAntigravityLogin(entry, 1000);
      const env = lastEnv();
      expect(env.HTTPS_PROXY).toBe(follows ? 'http://127.0.0.1:8765' : undefined);
      const child = vi.mocked(spawn).mock.results.at(-1)!.value as ReturnType<typeof fakeChild>;
      child.emit('close', 1);
      await pending;
    }
  });
});
