import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
const mocks = vi.hoisted(() => ({ run: vi.fn(), install: vi.fn() }));
vi.mock('node:child_process', async original => ({ ...await original<typeof import('node:child_process')>(), execFile: Object.assign(() => {}, { [Symbol.for('nodejs.util.promisify.custom')]: mocks.run }) }));
vi.mock('./runtimeProcess', async original => ({ ...await original<typeof import('./runtimeProcess')>(), runInstallerCommand: mocks.install }));
import { ensureRuntimeDependencies } from './localRuntimeDependencies';

const roots: string[] = [];
beforeEach(() => { mocks.run.mockReset(); mocks.install.mockReset(); });
afterEach(() => { for (const root of roots.splice(0)) fs.rmSync(root, { recursive: true, force: true }); });
function fixture() {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'comfy-deps-')); roots.push(root);
  fs.writeFileSync(path.join(root, 'requirements.txt'), 'comfy-kitchen==0.2.40');
  return { root, copy: { directory: root, python: path.join(root, 'python/python.exe'), customNodePaths: [] } };
}
const missing = { issues: [{ requirement: 'comfy-kitchen==0.2.40', installed: '0.2.35' }], unsupported: [] };
describe('read-only checks of the selected environment', () => {
  it('reports version mismatch without silently installing packages', async () => {
    const { root, copy } = fixture(); mocks.run.mockResolvedValue({ stdout: JSON.stringify(missing) });
    await expect(ensureRuntimeDependencies(copy, root, new AbortController().signal)).rejects.toThrow('comfy-kitchen==0.2.40（现有 0.2.35）');
    expect(mocks.install).not.toHaveBeenCalled();
    expect(JSON.parse(fs.readFileSync(path.join(root, 'dependencies.json'), 'utf8'))).toEqual(missing);
  });
  it('accepts satisfied requirements without installing or upgrading anything', async () => {
    const { root, copy } = fixture();
    mocks.run.mockResolvedValueOnce({ stdout: '{"issues":[],"unsupported":[]}' });
    await ensureRuntimeDependencies(copy, root, new AbortController().signal);
    expect(mocks.install).not.toHaveBeenCalled(); expect(mocks.run).toHaveBeenCalledTimes(1);
  });
  it('records custom dependency sources without executing them', async () => {
    const { root, copy } = fixture(); mocks.run.mockResolvedValue({ stdout: JSON.stringify({ ...missing, unsupported: ['--index-url private'] }) });
    await expect(ensureRuntimeDependencies(copy, root, new AbortController().signal)).rejects.toThrow('检查报告');
    expect(mocks.install).not.toHaveBeenCalled();
    expect(JSON.parse(fs.readFileSync(path.join(root, 'dependencies.json'), 'utf8')).unsupported).toEqual(['--index-url private']);
  });
});
