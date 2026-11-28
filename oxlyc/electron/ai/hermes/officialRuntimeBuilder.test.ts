import { afterEach, expect, it, vi } from 'vitest';
import { promises as fs } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createOfficialDesktopWorkspace, officialBuildEnvironment, runOfficialBuildStep } from './officialRuntimeBuilder';
import * as runtimeProcess from './runtimeProcess';

afterEach(() => { vi.unstubAllEnvs(); vi.restoreAllMocks(); });
it('isolates build caches and profiles without inheriting real account secrets or executable search paths', () => {
  vi.stubEnv('OPENAI_API_KEY', 'private-account-token'); vi.stubEnv('HERMES_HOME', 'real-agent-profile');
  vi.stubEnv('NODE_OPTIONS', '--require attacker.js'); vi.stubEnv('PYTHONPATH', 'untrusted-source');
  vi.stubEnv('PATH', 'untrusted-bin'); vi.stubEnv('UV_INDEX_URL', 'https://private-index-with-credential.test');
  const root = path.resolve('test-owned-candidate'), node = path.join(root, 'tools', 'node');
  const env = officialBuildEnvironment(root, [node]);
  expect(env.OPENAI_API_KEY).toBeUndefined(); expect(env.NODE_OPTIONS).toBeUndefined();
  expect(env.PYTHONPATH).toBeUndefined(); expect(env.UV_INDEX_URL).toBeUndefined();
  expect(env.PATH).not.toContain('untrusted-bin'); expect(env.PATH?.startsWith(node)).toBe(true);
  for (const key of ['HOME', 'USERPROFILE', 'APPDATA', 'LOCALAPPDATA', 'TEMP', 'HERMES_HOME', 'UV_CACHE_DIR', 'NPM_CONFIG_CACHE'])
    expect(env[key]?.startsWith(path.join(root, '.official-build'))).toBe(true);
  expect(env.UV_PYTHON_DOWNLOADS).toBe('never'); expect(env.UV_LINK_MODE).toBe('copy');
  expect(env.NPM_CONFIG_IGNORE_SCRIPTS).toBe('true'); expect(env.HERMES_DISABLE_LAZY_INSTALLS).toBe('1');
});

it('cancels the owned build process and waits until its process tree has stopped', async () => {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), 'official-child-cancel-'));
  const signal = new AbortController();
  const originalStop = runtimeProcess.stopOwnedHermesProcess;
  let treeCleanupSettled = false;
  vi.spyOn(runtimeProcess, 'stopOwnedHermesProcess').mockImplementation(async child => {
    await originalStop(child); await new Promise(resolve => setTimeout(resolve, 150)); treeCleanupSettled = true;
  });
  const output = path.join(root, 'ids.json');
  const script = `const fs=require('node:fs'); const {spawn}=require('node:child_process');
    const child=spawn(process.execPath,['-e','setInterval(()=>{},1000)'],{stdio:'ignore',windowsHide:true});
    fs.writeFileSync(process.argv[1],JSON.stringify([process.pid,child.pid]));setInterval(()=>{},1000);`;
  const pending = runOfficialBuildStep(process.execPath, ['-e', script, output], root, process.env, signal.signal);
  // Attach rejection immediately, before aborting, to avoid unhandled-rejection noise.
  const outcome = pending.catch(error => error);
  try {
    await vi.waitFor(async () => expect(JSON.parse(await fs.readFile(output, 'utf8'))).toHaveLength(2), { timeout: 5000 });
    const ids: number[] = JSON.parse(await fs.readFile(output, 'utf8'));
    signal.abort(Error('cancel owned build'));
    expect(await outcome).toMatchObject({ message: 'cancel owned build' });
    expect(treeCleanupSettled).toBe(true);
    // Windows taskkill /T owns both launcher and nested interpreter; POSIX's
    // existing runtime helper owns only the process and is tested accordingly.
    for (const pid of process.platform === 'win32' ? ids : ids.slice(0, 1)) expect(() => process.kill(pid, 0)).toThrow();
    if (process.platform !== 'win32') { try { process.kill(ids[1]); } catch { /* already gone */ } }
  } finally { signal.abort(); await outcome; await fs.rm(root, { recursive: true, force: true }); }
}, 10000);

it('bounds a silent build child with a timeout', async () => {
  await expect(runOfficialBuildStep(process.execPath, ['-e', 'setInterval(()=>{},1000)'], process.cwd(), process.env, undefined, 100))
    .rejects.toThrow('OFFICIAL_BUILD_TIMEOUT');
});

it('preserves the candidate when process-tree cleanup cannot be confirmed, even after launcher close', async () => {
  const originalStop = runtimeProcess.stopOwnedHermesProcess;
  vi.spyOn(runtimeProcess, 'stopOwnedHermesProcess').mockImplementation(async child => {
    await originalStop(child); await new Promise(resolve => setTimeout(resolve, 50)); throw Error('tree termination unconfirmed');
  });
  await expect(runOfficialBuildStep(process.execPath, ['-e', 'setInterval(()=>{},1000)'], process.cwd(), process.env, undefined, 100))
    .rejects.toMatchObject({ message: 'OFFICIAL_BUILD_PROCESS_CLEANUP_FAILED', preserveCandidate: true });
});

it('runs a real lifecycle child from a physical short checkout while a deep backend stays unchanged', async () => {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), 'hb-'));
  const source = path.join(root, ...Array.from({ length: 6 }, (_, n) => `${n}-${'deep'.repeat(10)}`));
  let workspace: Awaited<ReturnType<typeof createOfficialDesktopWorkspace>> | undefined;
  try {
    await fs.mkdir(source, { recursive: true });
    await fs.writeFile(path.join(source, 'package.json'), '{"name":"isolated-fixture"}');
    await fs.writeFile(path.join(source, 'lifecycle.cjs'), 'require("node:fs").writeFileSync("proof.json",JSON.stringify({cwd:process.cwd()}))');
    expect(source.length).toBeGreaterThan(260);
    if (process.platform === 'win32') await expect(runOfficialBuildStep(process.execPath,
      ['-e', 'process.exit(0)'], source, process.env)).rejects.toThrow();
    workspace = await createOfficialDesktopWorkspace(source, undefined, root);
    expect(await fs.realpath(workspace.repo)).toBe(workspace.repo);
    expect(workspace.repo.length).toBeLessThan(120);
    await runOfficialBuildStep(process.execPath, [path.join(workspace.repo, 'lifecycle.cjs')], workspace.repo, process.env);
    expect(JSON.parse(await fs.readFile(path.join(workspace.repo, 'proof.json'), 'utf8')).cwd).toBe(workspace.repo);
    expect(await fs.readFile(path.join(source, 'package.json'), 'utf8')).toBe('{"name":"isolated-fixture"}');
    await expect(fs.stat(path.join(source, 'proof.json'))).rejects.toMatchObject({ code: 'ENOENT' });
    await workspace.dispose();
    await expect(fs.stat(workspace.root)).rejects.toMatchObject({ code: 'ENOENT' });
    expect(await fs.readFile(path.join(source, 'lifecycle.cjs'), 'utf8')).toContain('proof.json');
  } finally { await workspace?.dispose(); await fs.rm(root, { recursive: true, force: true }); }
}, 15_000);

it('does not create a checkout for cancellation or leave one behind when TEMP is too deep', async () => {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), 'hb-'));
  try {
    const source = path.join(root, 'source'); await fs.mkdir(source);
    const aborted = new AbortController(); aborted.abort(Error('cancelled before copy'));
    await expect(createOfficialDesktopWorkspace(source, aborted.signal, root)).rejects.toThrow('cancelled before copy');
    expect(await fs.readdir(root)).toEqual(['source']);
    const deepTemp = path.join(root, 'temporary'.repeat(15)); await fs.mkdir(deepTemp);
    await expect(createOfficialDesktopWorkspace(source, undefined, deepTemp)).rejects.toThrow('OFFICIAL_BUILD_TEMP_PATH_TOO_LONG');
    expect(await fs.readdir(deepTemp)).toEqual([]);
  } finally { await fs.rm(root, { recursive: true, force: true }); }
});

it('refuses cleanup when the owned workspace was replaced with a junction', async () => {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), 'hb-'));
  let workspace: Awaited<ReturnType<typeof createOfficialDesktopWorkspace>> | undefined;
  let moved: string | undefined;
  try {
    const source = path.join(root, 'source'), outside = path.join(root, 'outside');
    await fs.mkdir(source); await fs.mkdir(outside); await fs.writeFile(path.join(outside, 'keep'), 'unrelated');
    workspace = await createOfficialDesktopWorkspace(source, undefined, root);
    moved = workspace.root + '-owned'; await fs.rename(workspace.root, moved);
    await fs.symlink(outside, workspace.root, process.platform === 'win32' ? 'junction' : 'dir');
    await expect(workspace.dispose()).rejects.toThrow();
    expect(await fs.readFile(path.join(outside, 'keep'), 'utf8')).toBe('unrelated');
    await fs.unlink(workspace.root); workspace = undefined;
  } finally { await workspace?.dispose(); await fs.rm(root, { recursive: true, force: true }); }
});
