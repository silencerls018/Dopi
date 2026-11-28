import { afterEach, describe, expect, it, vi } from 'vitest';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { chooseRuntimeTarget } from './runtimeManifest';
import { matchesRuntime, runtimeEnvironment } from './runtimeProcess';
import { claimRuntimeRoot, ComfyRuntimeManager, lockRuntimeRoot } from './runtimeManager';
import type { RuntimeInstalled } from './runtimeContract';
import { discoverExistingRuntimes } from './runtimeDiscovery';
import { readRuntimeSelections } from './runtimeRegistry';

const mocks = vi.hoisted(() => ({ download: vi.fn() }));
vi.mock('./runtimeDownload', () => ({ downloadArtifact: mocks.download, extractArtifact: vi.fn() }));
const roots: string[] = [];
const root = () => { const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'comfy-safe-')); roots.push(dir); return dir; };
afterEach(() => { vi.restoreAllMocks(); mocks.download.mockReset(); for (const dir of roots.splice(0)) fs.rmSync(dir, { recursive: true, force: true }); });
describe('runtime ownership and first install', () => {
  it('persists added folders across manager recreation without changing the active service binding', () => {
    const settings = root(), installation = root(), core = path.join(installation, 'ComfyUI');
    fs.mkdirSync(path.join(core, 'comfy'), { recursive: true });
    fs.writeFileSync(path.join(core, 'main.py'), 'fixture'); fs.writeFileSync(path.join(core, 'comfy', 'cli_args.py'), 'fixture');
    const original = '{"existing":"active-service"}';
    fs.writeFileSync(path.join(settings, 'comfyui-local.json'), original);
    new ComfyRuntimeManager(settings, root()).rememberLocal(installation);
    const fresh = new ComfyRuntimeManager(settings, root());
    expect(fresh.inspectLocal(installation).directory).toBe(core);
    expect(readRuntimeSelections(settings).selected).toBe(installation);
    expect(fs.readFileSync(path.join(settings, 'comfyui-local.json'), 'utf8')).toBe(original);
    const saved = fs.readFileSync(path.join(settings, 'comfyui-added-installations.json'), 'utf8');
    expect(() => fresh.rememberLocal(path.join(installation, 'invalid'))).toThrow('主程序');
    expect(fs.readFileSync(path.join(settings, 'comfyui-added-installations.json'), 'utf8')).toBe(saved);
  });
  it('finds a stopped MiniMax installation without reading or changing its settings', async () => {
    const home = root(), backend = path.join(home, '.hub', 'plugin-data', 'comfyui', 'backend');
    const directory = path.join(backend, 'candidate', 'ComfyUI'); fs.mkdirSync(directory, { recursive: true });
    fs.writeFileSync(path.join(directory, 'main.py'), '# existing backend');
    fs.mkdirSync(path.join(directory, 'comfy')); fs.writeFileSync(path.join(directory, 'comfy', 'cli_args.py'), '# fixture');
    fs.writeFileSync(path.join(backend, 'current.json'), JSON.stringify({ directory: 'candidate' }));
    expect(await discoverExistingRuntimes(home, [])).toEqual([expect.objectContaining({ label: 'MiniMax 后端', directory: path.dirname(backend), python: null })]);
    expect(fs.readFileSync(path.join(directory, 'main.py'), 'utf8')).toBe('# existing backend');
    expect(await discoverExistingRuntimes(root(), [])).toEqual([]);
  });
  it('never claims or changes a pre-existing installation/data directory', () => {
    const dir = root(), original = Buffer.from('existing model data'); fs.writeFileSync(path.join(dir, 'model.safetensors'), original);
    expect(() => claimRuntimeRoot(dir)).toThrow('已有文件');
    expect(fs.readdirSync(dir)).toEqual(['model.safetensors']); expect(fs.readFileSync(path.join(dir, 'model.safetensors'))).toEqual(original);
  });
  it('allows resuming an owned directory but refuses overlapping operations', () => {
    const dir = root(); expect(claimRuntimeRoot(dir)).toBe(dir); expect(claimRuntimeRoot(dir)).toBe(dir);
    const unlock = lockRuntimeRoot(dir); expect(() => lockRuntimeRoot(dir)).toThrow('另一个'); unlock(); lockRuntimeRoot(dir)();
  });
  it('rejects filesystem roots and MiniMax managed folders', () => {
    expect(() => claimRuntimeRoot(path.parse(root()).root)).toThrow('独立');
    expect(() => claimRuntimeRoot(path.join(root(), '.hub', 'backend'))).toThrow('独立');
  });
  it('selects CUDA 13 only for compatible hardware and driver', () => {
    expect(chooseRuntimeTarget([{ name: 'RTX 4060', compute: 8.9, driver: 610 }])).toBe('cuda12');
    expect(chooseRuntimeTarget([{ name: 'RTX 5090', compute: 12, driver: 580 }])).toBe('cuda13');
    expect(chooseRuntimeTarget([{ name: 'RTX 5090', compute: 12, driver: 570 }])).toBe('cpu');
    expect(chooseRuntimeTarget([{ name: 'AMD Radeon', compute: 0, driver: 0 }])).toBe('directml');
  });
  it('does not inherit Python/Hub settings and puts caches in the owned root', () => {
    vi.stubEnv('PYTHONPATH', 'C:\\foreign'); vi.stubEnv('PYTHONHOME', 'C:\\foreign'); vi.stubEnv('HUB_PLUGIN_DATA_DIR', 'C:\\foreign');
    const dir = root(), env = runtimeEnvironment(dir, path.join(dir, 'python.exe'));
    expect(env.PYTHONPATH).toBeUndefined(); expect(env.PYTHONHOME).toBeUndefined(); expect(env.HUB_PLUGIN_DATA_DIR).toBeUndefined();
    expect(env.HF_HOME).toBe(path.join(dir, 'data', 'cache', 'huggingface')); vi.unstubAllEnvs();
  });
  it('requires both owned backend entry and data directory to identify a service', () => {
    const dir = root(), record = { root: dir, release: '12345678' } as RuntimeInstalled;
    expect(matchesRuntime(record, ['main.py', '--base-directory', path.join(dir, 'data')])).toBe(false);
    expect(matchesRuntime(record, [path.join(dir, 'r', record.release, 'comfyui-backend', 'ComfyUI', 'main.py'), '--base-directory', path.join(dir, 'data')])).toBe(true);
  });
  it.runIf(process.platform === 'win32' && process.arch === 'x64')('keeps a previous installation pointer and user data intact when a new download fails', async () => {
    const settings = root(), install = path.join(root(), 'new'); const previous = JSON.stringify({ root: 'C:\\existing-owned-runtime' });
    fs.writeFileSync(path.join(settings, 'comfyui-runtime.json'), previous); mocks.download.mockRejectedValue(new Error('network failed'));
    const manager = new ComfyRuntimeManager(settings, install); manager.install(install, 'cpu');
    expect((await manager.settled()).phase).toBe('failed');
    expect(fs.readFileSync(path.join(settings, 'comfyui-runtime.json'), 'utf8')).toBe(previous);
    expect(fs.existsSync(path.join(install, 'current.json'))).toBe(false);
    expect(fs.existsSync(path.join(install, '.operation.lock'))).toBe(false);
  });
  it.runIf(process.platform === 'win32' && process.arch === 'x64')('cancels before activation and releases the operation lock', async () => {
    const settings = root(), install = path.join(root(), 'new');
    mocks.download.mockImplementation((_artifact, _dir, signal: AbortSignal) => new Promise((_resolve, reject) => signal.addEventListener('abort', () => reject(new Error('cancelled')), { once: true })));
    const manager = new ComfyRuntimeManager(settings, install); manager.install(install, 'cpu'); manager.cancel();
    expect((await manager.settled()).phase).toBe('cancelled');
    expect(fs.existsSync(path.join(install, 'current.json'))).toBe(false);
    expect(fs.existsSync(path.join(settings, 'comfyui-runtime.json'))).toBe(false);
  });
});
