import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { nativeCliCandidates } from '../nativeCliDiscovery';
import { writePeFixture } from '../clientDiscovery/peFixtures';
import { readWorkBuddyInstallationHint, rememberWorkBuddyInstallation, resolveWorkBuddyEntry } from './installationDiscovery';
let root: string;
beforeEach(() => { root = fs.mkdtempSync(path.join(os.tmpdir(), 'oxlyc-codebuddy-discovery-')); });
afterEach(() => {
  if (path.dirname(path.resolve(root)) !== path.resolve(os.tmpdir())) throw new Error('Unexpected fixture root');
  fs.rmSync(root, { recursive: true, force: true });
});
describe('official CodeBuddy distribution', () => {
  it('does not fall back to the development dependency bundled CLI on a clean computer', () => {
    expect(resolveWorkBuddyEntry('', [], {}, root)).toBeNull();
  });
  it('migrates a stale desktop selection without opening any of its internal files', () => {
    const cli = writePeFixture(path.join(root, 'codebuddy.exe'));
    expect(resolveWorkBuddyEntry(path.join(root, 'removed', 'WorkBuddy.exe'), [cli], {}, root)?.hostExe).toBe(cli);
    expect(resolveWorkBuddyEntry('', [path.join(root, 'WorkBuddy.exe')], {}, root)).toBeNull();
  });
  it('finds the official user-local installation and rejects a remembered SDK CLI', () => {
    const cli = path.join(root, 'codebuddy', 'bin', 'codebuddy.exe');
    writePeFixture(cli);
    const candidates = nativeCliCandidates('workbuddy', { LOCALAPPDATA: root }, root, 'win32');
    expect(resolveWorkBuddyEntry('', candidates, {}, root)?.hostExe).toBe(cli);
    const old = path.join(root, 'node_modules', '@tencent-ai', 'agent-sdk', 'cli', 'bin', 'codebuddy');
    fs.mkdirSync(path.dirname(old), { recursive: true }); fs.writeFileSync(old, 'fixture');
    expect(resolveWorkBuddyEntry('', [old], {}, root)).toBeNull();
  });
  it('accepts a public official CLI bin and remembers it without changing account settings', () => {
    const installDir = path.join(root, 'official'), runtimeScript = path.join(installDir, 'bin', 'codebuddy');
    fs.mkdirSync(path.dirname(runtimeScript), { recursive: true });
    fs.writeFileSync(runtimeScript, 'fixture'); fs.writeFileSync(path.join(installDir, 'package.json'), JSON.stringify({ name: '@tencent-ai/codebuddy-code' }));
    const entry = { hostExe: process.execPath, runtimeScript, installDir };
    expect(resolveWorkBuddyEntry(runtimeScript)).toEqual(entry);
    rememberWorkBuddyInstallation(root, entry);
    expect(readWorkBuddyInstallationHint(root)).toBe(runtimeScript);
    expect(fs.existsSync(path.join(root, 'workbuddy-agent.json'))).toBe(false);
  });
  it('rejects an invalid explicit selection without silently selecting a different CLI', () => {
    expect(resolveWorkBuddyEntry(path.join(root, 'codebuddy.exe'))).toBeNull();
    const runtimeScript = path.join(root, 'bin', 'codebuddy');
    fs.mkdirSync(path.dirname(runtimeScript)); fs.writeFileSync(runtimeScript, 'fixture');
    expect(resolveWorkBuddyEntry(runtimeScript)).toBeNull();
    expect(resolveWorkBuddyEntry('codebuddy.exe')).toBeNull();
  });
  it('recognizes a custom install directory but ignores same-name desktop programs and private helpers', () => {
    const custom = path.join(root, '应用 自选目录');
    const cli = writePeFixture(path.join(custom, 'bin', 'codebuddy-code.exe'));
    const gui = writePeFixture(path.join(root, 'CodeBuddy.exe'), 2);
    const helper = writePeFixture(path.join(root, 'resources/app/bin/codebuddy.exe'));
    expect(resolveWorkBuddyEntry('', [gui, helper, custom], {}, root)?.hostExe).toBe(cli);
    expect(resolveWorkBuddyEntry(gui, [custom], {}, root)).toBeNull();
    expect(resolveWorkBuddyEntry(helper, [custom], {}, root)).toBeNull();
    expect(resolveWorkBuddyEntry('', [gui, helper], {}, root)).toBeNull();
  });
  it('accepts a PATH shim only through its verified npm package', () => {
    const shim = path.join(root, 'codebuddy.cmd');
    fs.writeFileSync(shim, 'exit 1');
    expect(resolveWorkBuddyEntry('', [shim], {}, root)).toBeNull();
    const pkg = path.join(root, 'node_modules/@tencent-ai/codebuddy-code');
    const runtimeScript = path.join(pkg, 'bin/codebuddy');
    fs.mkdirSync(path.dirname(runtimeScript), { recursive: true });
    fs.writeFileSync(runtimeScript, '');
    fs.writeFileSync(path.join(pkg, 'package.json'), '{"name":"@tencent-ai/codebuddy-code"}');
    expect(resolveWorkBuddyEntry('', [shim], {}, root)?.runtimeScript).toBe(runtimeScript);
    expect(resolveWorkBuddyEntry(shim, [], {}, root)).toBeNull();
  });
});
