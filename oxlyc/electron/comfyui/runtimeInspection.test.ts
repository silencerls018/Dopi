import { afterEach, describe, expect, it, vi } from 'vitest';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { ComfyRuntimeManager } from './runtimeManager';
import { rememberRuntimeSelection } from './runtimeRegistry';

const calls = vi.hoisted(() => ({ scan: vi.fn(), probe: vi.fn(async () => null) }));
vi.mock('./runtimeDiscoveryBackground', () => ({ discoverRuntimesInBackground: calls.scan }));
vi.mock('./runtimeRunningServices', () => ({ runningRuntimeServices: async () => [] }));
vi.mock('./runtimeProcess', async original => ({ ...await original<typeof import('./runtimeProcess')>(), probeRuntime: calls.probe,
  inspectHardware: async () => ({ recommended: 'cpu', hardware: 'fixture' }) }));
const roots: string[] = [];
const root = () => { const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'comfy-inspect-')); roots.push(dir); return dir; };
afterEach(() => { for (const dir of roots.splice(0)) fs.rmSync(dir, { recursive: true, force: true }); vi.clearAllMocks(); });
describe('explicit background discovery', () => {
  it('remembers the selected service for new nodes without starting discovery', () => {
    const settings = root(), manager = new ComfyRuntimeManager(settings, root());
    manager.rememberWorkflowServer('http://127.0.0.1:32188');
    expect(new ComfyRuntimeManager(settings, root()).preferredWorkflowServer()).toBe('http://127.0.0.1:32188');
    expect(calls.scan).not.toHaveBeenCalled();
  });
  it('never scans on normal inspection, even in a fresh install or after the old 15-second TTL', async () => {
    const settings = root(), manager = new ComfyRuntimeManager(settings, root());
    await manager.inspect(); vi.spyOn(Date, 'now').mockReturnValue(Date.now() + 3600_000);
    try { await manager.inspect(); await new ComfyRuntimeManager(settings, root()).inspect(); }
    finally { vi.restoreAllMocks(); }
    expect(calls.scan).not.toHaveBeenCalled();
  });
  it('deduplicates user scans and lets ordinary inspection return while the worker is still running', async () => {
    const settings = root(), manager = new ComfyRuntimeManager(settings, root());
    let finish!: (value: unknown) => void;
    calls.scan.mockImplementation(() => new Promise(resolve => { finish = resolve; }));
    const first = manager.inspect(undefined, [], true, true), second = manager.inspect(undefined, [], true, true);
    expect((await manager.inspect(undefined, [])).existingInstallations).toEqual([]);
    expect(calls.scan).toHaveBeenCalledTimes(1);
    const directory = path.join(root(), 'offline-drive');
    const found = { installations: [{ directory, label: 'F drive', layout: 'portable', python: null, source: 'scan' }], limited: false, scanned: 1, driveCount: 2 };
    finish(found); await Promise.all([first, second]);
    const fresh = await new ComfyRuntimeManager(settings, root()).inspect(undefined, []);
    expect(fresh.existingInstallations).toEqual(found.installations); expect(calls.scan).toHaveBeenCalledTimes(1);
  });
  it('retains manually added paths across scans, manager recreation and disconnected disks', async () => {
    const settings = root(), directory = path.join(root(), 'unmounted');
    rememberRuntimeSelection(settings, directory, { directory, python: null, models: [], layout: 'custom' });
    calls.scan.mockResolvedValue({ installations: [], limited: true, scanned: 4, driveCount: 2 });
    await new ComfyRuntimeManager(settings, root()).inspect(undefined, [], true, true);
    expect((await new ComfyRuntimeManager(settings, root()).inspect(undefined, [])).existingInstallations).toEqual([
      expect.objectContaining({ directory, remembered: true }),
    ]);
  });
});
