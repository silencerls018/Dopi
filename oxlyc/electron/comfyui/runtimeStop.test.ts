import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { stopRuntime } from './runtimeStop';
import { selectRuntimeProcess, type RuntimeProcess } from './runtimeStopWindows';
import { runtimeServiceSpecs, rememberRuntimeRoot } from './runtimeServices';
import { ComfyRuntimeManager } from './runtimeManager';

const mocks = vi.hoisted(() => ({ probe: vi.fn(), inspect: vi.fn(), terminate: vi.fn(), fetch: vi.fn(), running: vi.fn() }));
vi.mock('./runtimeRunningServices', () => ({ runningRuntimeServices: mocks.running }));
vi.mock('./runtimeProcess', async original => ({ ...await original<typeof import('./runtimeProcess')>(), probeRuntime: mocks.probe }));
vi.mock('./runtimeStopWindows', async original => ({ ...await original<typeof import('./runtimeStopWindows')>(), inspectRuntimeProcess: mocks.inspect, terminateRuntimeProcess: mocks.terminate }));
const roots: string[] = [];
function temp() { const root = fs.mkdtempSync(path.join(os.tmpdir(), 'comfy-stop-')); roots.push(root); return root; }
const spec = { root: path.resolve('stop-fixture/data-owner'), directory: path.resolve('stop-fixture/ComfyUI'), python: path.resolve('stop-fixture/python/python.exe'), port: 29991 };
const argv = [path.join(spec.directory, 'main.py'), '--base-directory', path.join(spec.root, 'data')];
const identity = (pid: number, parent = 0, python = spec.python, args = argv): RuntimeProcess => ({ ProcessId: pid, ParentProcessId: parent, ExecutablePath: python, CommandLine: [python, ...args].map(value => '"' + value + '"').join(' '), CreationDate: '2026-10-27T00:00:00.000Z' });
beforeEach(() => {
  mocks.running.mockResolvedValue([]);
  mocks.probe.mockResolvedValue({ version: 'test', argv }); mocks.inspect.mockResolvedValue({ process: identity(10), listener: identity(10) });
  mocks.fetch.mockImplementation(() => Promise.resolve(new Response(JSON.stringify({ queue_running: [], queue_pending: [] }))));
  mocks.terminate.mockImplementation(async () => { mocks.probe.mockResolvedValue(null); }); vi.stubGlobal('fetch', mocks.fetch);
});
afterEach(() => { vi.resetAllMocks(); vi.unstubAllGlobals(); for (const root of roots.splice(0)) fs.rmSync(root, { recursive: true, force: true }); });
describe('owned ComfyUI stop', () => {
  it('does not guess a stopped environment when several receipts reused its port', () => {
    const settings = temp(), manager = new ComfyRuntimeManager(settings, temp());
    const roots = ['a', 'b'].map(letter => path.join(settings, 'comfyui-local', letter.repeat(20)));
    for (const root of roots) { fs.mkdirSync(root, { recursive: true }); fs.writeFileSync(path.join(root, 'runtime-process.json'), JSON.stringify({ ...spec, root, extraArgs: [] })); }
    expect(manager.knownService('http://127.0.0.1:29991')).toBeUndefined();
    expect(manager.knownService('http://127.0.0.1:29991', roots[1])?.root).toBe(roots[1]);
  });
  it('lists and safely stops an old owned service even if its saved port is stale', async () => {
    const settings = temp(), root = path.join(settings, 'comfyui-local', 'a'.repeat(20));
    fs.mkdirSync(root, { recursive: true }); fs.writeFileSync(path.join(root, 'runtime-process.json'), JSON.stringify({ ...spec, root }));
    const liveArgv = [argv[0], '--base-directory', path.join(root, 'data')];
    mocks.running.mockResolvedValue([{ port: 29992, pid: 10, directory: spec.directory }]);
    mocks.probe.mockImplementation(async base => base === 'http://127.0.0.1:29992' ? { version: 'test', argv: liveArgv } : null);
    const manager = new ComfyRuntimeManager(settings, temp()), inspection = await manager.inspect();
    expect(inspection.services).toMatchObject([{ baseUrl: 'http://127.0.0.1:29992', owned: true, directory: spec.directory, pid: 10 }]);
    await manager.stop('http://127.0.0.1:29992', true);
    expect(mocks.inspect).toHaveBeenCalledWith(expect.objectContaining({ root, port: 29992 }));
  });
  it('matches the listening process by Python, exact core and owned data directory', () => {
    const actual = identity(10);
    expect(selectRuntimeProcess(spec, 10, [actual])).toEqual(actual);
    expect(selectRuntimeProcess(spec, 11, [actual])).toBeNull();
    expect(selectRuntimeProcess(spec, 10, [identity(10, 0, spec.python, [argv[0], '--base-directory', path.join(spec.root, 'data-other')])])).toBeNull();
    expect(selectRuntimeProcess(spec, 10, [identity(10, 0, path.resolve('other/python.exe'))])).toBeNull();
  });
  it('stops the verified venv parent tree without claiming another Python service', () => {
    const parent = identity(10), child = identity(11, 10, path.resolve('base-python/python.exe'));
    expect(selectRuntimeProcess(spec, 11, [parent, child])).toEqual(parent);
    expect(selectRuntimeProcess(spec, 11, [parent, { ...child, CommandLine: 'python another.py' }])).toBeNull();
  });
  it('recognizes only the verified base interpreter recorded by the console-free venv launcher', () => {
    const executable = path.resolve('base-python/python.exe'), child = identity(11, 0, executable);
    expect(selectRuntimeProcess({ ...spec, executable }, 11, [child])).toEqual(child);
    expect(selectRuntimeProcess(spec, 11, [child])).toBeNull();
    expect(selectRuntimeProcess({ ...spec, executable }, 11, [{ ...child, CommandLine: 'python another.py' }])).toBeNull();
  });
  it('app shutdown stops its own service with tasks, but leaves other app owners and borrowed services alone', async () => {
    const settings = temp(), owned = path.join(settings, 'comfyui-local', 'c'.repeat(20)), foreign = path.join(settings, 'comfyui-local', 'd'.repeat(20));
    for (const [root, ownerPid, port] of [[owned, process.pid, 29991], [foreign, process.pid + 1, 29992]] as const) {
      fs.mkdirSync(root, { recursive: true }); fs.writeFileSync(path.join(root, 'runtime-process.json'), JSON.stringify({ ...spec, root, ownerPid, port }));
    }
    mocks.probe.mockResolvedValue({ version: 'test', argv: [argv[0], '--base-directory', path.join(owned, 'data')] });
    const manager = new ComfyRuntimeManager(settings, temp());
    const stop = vi.spyOn(manager, 'stop').mockResolvedValue({ stopped: true, promptIds: ['active-job'] });
    const after = vi.fn(); await manager.shutdown(undefined, after);
    expect(stop).toHaveBeenCalledOnce(); expect(stop.mock.calls[0].slice(0, 2)).toEqual(['http://127.0.0.1:29991', true]);
    expect(after).toHaveBeenCalledWith('http://127.0.0.1:29991');
  });
  it('asks before stopping running or queued jobs and does not touch processes', async () => {
    mocks.fetch.mockResolvedValue(new Response(JSON.stringify({ queue_running: [[0, 'run']], queue_pending: [[1, 'queued']] })));
    expect(await stopRuntime(spec, false)).toEqual({ stopped: false, running: 1, queued: 1 });
    expect(mocks.inspect).not.toHaveBeenCalled(); expect(mocks.terminate).not.toHaveBeenCalled();
  });
  it('captures drafts before an idle stop and verifies the service is gone', async () => {
    const capture = vi.fn(async () => { expect(mocks.terminate).not.toHaveBeenCalled(); });
    expect(await stopRuntime(spec, false, capture)).toEqual({ stopped: true, promptIds: [] });
    expect(capture).toHaveBeenCalledOnce(); expect(mocks.terminate).toHaveBeenCalledOnce();
  });
  it('requires confirmation if a job appears during the ownership/capture checks', async () => {
    mocks.fetch.mockResolvedValueOnce(new Response('{"queue_running":[],"queue_pending":[]}'))
      .mockResolvedValueOnce(new Response('{"queue_running":[[0,"new-job"]],"queue_pending":[]}'));
    expect(await stopRuntime(spec, false)).toEqual({ stopped: false, running: 1, queued: 0 });
    expect(mocks.terminate).not.toHaveBeenCalled();
  });
  it('returns confirmed interrupted job ids and refuses an unverified queue or a failed draft save', async () => {
    mocks.fetch.mockImplementation(() => Promise.resolve(new Response('{"queue_running":[[0,"run"]],"queue_pending":[]}')));
    expect(await stopRuntime(spec, true)).toEqual({ stopped: true, promptIds: ['run'] });
    mocks.probe.mockResolvedValue({ version: 'test', argv }); mocks.terminate.mockClear();
    await expect(stopRuntime(spec, true, async () => { throw new Error('save failed'); })).rejects.toThrow('save failed');
    expect(mocks.terminate).not.toHaveBeenCalled();
    mocks.fetch.mockResolvedValue(new Response('{}'));
    await expect(stopRuntime(spec, true)).rejects.toThrow('任务状态'); expect(mocks.terminate).not.toHaveBeenCalled();
  });
  it('rejects a different backend and a remote URL even if it reports copied launch arguments', async () => {
    mocks.probe.mockResolvedValue({ version: 'test', argv: ['other.py'] });
    await expect(stopRuntime(spec, true)).rejects.toThrow('归属'); expect(mocks.terminate).not.toHaveBeenCalled();
    const settings = temp(); mocks.probe.mockResolvedValue({ version: 'test', argv });
    await expect(new ComfyRuntimeManager(settings, temp()).stop('http://remote.example:29991', true)).rejects.toThrow('不是由 Dopi');
  });
  it('rediscovers multiple service receipts and legacy launch metadata without changing their data', () => {
    const settings = temp(), a = path.join(settings, 'comfyui-local', 'a'.repeat(20)), b = path.join(settings, 'comfyui-local', 'b'.repeat(20));
    fs.mkdirSync(a, { recursive: true }); fs.mkdirSync(b, { recursive: true });
    fs.writeFileSync(path.join(a, 'runtime-process.json'), JSON.stringify({ ...spec, root: a }));
    const log = '[Oxlyc launch] ' + JSON.stringify({ python: spec.python, directory: spec.directory, args: [argv[0], '--base-directory', path.join(b, 'data'), '--port', '29992'] }) + '\n';
    fs.writeFileSync(path.join(b, 'backend.log'), log); rememberRuntimeRoot(settings, a);
    const found = runtimeServiceSpecs(settings, null, null);
    expect(found).toHaveLength(2); expect(found.map(item => item.port).sort()).toEqual([29991, 29992]);
    expect(fs.readFileSync(path.join(b, 'backend.log'), 'utf8')).toBe(log);
  });
});
