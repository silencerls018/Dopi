import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { ComfyRuntimeManager } from './runtimeManager';
import { readLocalBinding } from './localRuntime';

const calls = vi.hoisted(() => ({ run: vi.fn(), launch: vi.fn(), probe: vi.fn() }));
vi.mock('node:child_process', async importOriginal => ({ ...await importOriginal<typeof import('node:child_process')>(),
  execFile: Object.assign(() => {}, { [Symbol.for('nodejs.util.promisify.custom')]: calls.run }) }));
vi.mock('./runtimeLauncher', async importOriginal => ({ ...await importOriginal<typeof import('./runtimeLauncher')>(), launchComfyRuntime: calls.launch }));
vi.mock('./runtimeProcess', async importOriginal => ({ ...await importOriginal<typeof import('./runtimeProcess')>(), probeRuntime: calls.probe, freePort: async () => 32189 }));
const roots: string[] = [];
const temp = () => { const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'comfy-auto-')); roots.push(dir); return dir; };
const put = (file: string) => { fs.mkdirSync(path.dirname(file), { recursive: true }); fs.writeFileSync(file, 'original'); };
const help = '--base-directory --user-directory --input-directory --output-directory --temp-directory --extra-model-paths-config --disable-all-custom-nodes --directml';
const setup = () => {
  const directory = temp(), settings = temp(), source = path.join(directory, 'ComfyUI'), python = path.join(directory, 'python_embeded', 'python.exe');
  put(path.join(source, 'main.py')); put(path.join(source, 'comfy', 'cli_args.py')); put(python);
  return { directory, settings, source, python, manager: new ComfyRuntimeManager(settings, path.join(settings, 'unused-install')) };
};
function responses(native: boolean, directml = false) {
  calls.run.mockImplementation(async (_python: string, args: string[]) => ({ stdout: args.includes('--help') ? help : args.at(-1)!.includes('"missing"') ? '{"missing":[]}' : JSON.stringify({ native, directml }), stderr: '' }));
}
beforeEach(() => {
  calls.run.mockReset(); calls.launch.mockReset(); calls.probe.mockReset(); calls.probe.mockResolvedValue(null);
  calls.launch.mockImplementation(async (spec, _signal, update) => { update({ phase: 'ready', message: 'fixture healthy', root: spec.root, baseUrl: 'http://127.0.0.1:32189' }); return 32189; });
});
afterEach(() => { for (const dir of roots.splice(0)) fs.rmSync(dir, { recursive: true, force: true }); });
describe('one-directory startup validates and selects the matching environment', () => {
  it.each([false, true])('selects CPU/native from the selected Python, native=%s, with no user Python or mode', async native => {
    const test = setup(); responses(native); test.manager.useLocal({ directory: test.directory });
    expect((await test.manager.settled()).phase).toBe('ready');
    const spec = calls.launch.mock.calls[0][0]; expect(spec.python).toBe(test.python);
    expect(spec.extraArgs.includes('--cpu')).toBe(!native); expect(spec.extraArgs).not.toContain('--disable-all-custom-nodes');
    expect(readLocalBinding(test.settings)).toMatchObject({ directory: test.source, python: test.python, mode: 'auto' });
    expect(fs.readFileSync(test.python, 'utf8')).toBe('original');
    expect(calls.run.mock.calls.every(call => !call[1].includes('pip'))).toBe(true);
  });
  it('keeps explicit core-only mode available and records that it was a user choice', async () => {
    const test = setup(); responses(false); test.manager.useLocal({ directory: test.directory, customNodes: false });
    expect((await test.manager.settled()).phase).toBe('ready');
    expect(calls.launch.mock.calls[0][0].extraArgs).toContain('--disable-all-custom-nodes');
    expect(readLocalBinding(test.settings)).toMatchObject({ customNodes: false, customNodesConfigured: true });
  });
  it('reuses the first installation at its recorded port after another installation was selected', async () => {
    const first = setup(); responses(false); first.manager.useLocal({ directory: first.directory }); await first.manager.settled();
    const binding = readLocalBinding(first.settings)!;
    fs.writeFileSync(path.join(binding.root, 'runtime-process.json'), JSON.stringify(binding));
    const other = setup(); first.manager.useLocal({ directory: other.directory }); await first.manager.settled(); calls.launch.mockClear();
    calls.probe.mockImplementation(async base => base.endsWith('32189') ? { version: 'test', argv: [path.join(binding.directory, 'main.py'), '--base-directory', path.join(binding.root, 'data')] } : null);
    first.manager.useLocal({ directory: first.directory }); expect((await first.manager.settled()).phase).toBe('ready');
    expect(calls.launch).not.toHaveBeenCalled(); expect(readLocalBinding(first.settings)?.port).toBe(32189);
  });
  it.runIf(process.platform === 'win32')('uses DirectML only when the actual environment reports it available', async () => {
    const test = setup(); responses(false, true); test.manager.useLocal({ directory: test.directory });
    expect((await test.manager.settled()).phase).toBe('ready'); expect(calls.launch.mock.calls[0][0].extraArgs).toContain('--directml');
  });
  it('tries another associated package environment when the first is incomplete, and retains successful history', async () => {
    const test = setup(), venv = path.join(test.source, '.venv', process.platform === 'win32' ? 'Scripts/python.exe' : 'bin/python'); put(venv);
    responses(false); const successful = calls.run.getMockImplementation()!;
    calls.run.mockImplementation(async (python, ...args) => python === venv ? { stdout: '{"missing":["torch"]}', stderr: '' } : successful(python, ...args));
    test.manager.useLocal({ directory: test.directory }); expect((await test.manager.settled()).phase).toBe('ready');
    expect(readLocalBinding(test.settings)?.python).toBe(test.python);
    const second = setup(); responses(true);
    const manager = new ComfyRuntimeManager(test.settings, path.join(test.settings, 'unused'));
    manager.useLocal({ directory: second.directory }); expect((await manager.settled()).phase).toBe('ready');
    const history = JSON.parse(fs.readFileSync(path.join(test.settings, 'comfyui-local-installations.json'), 'utf8'));
    expect(history.map((item: { directory: string }) => item.directory)).toEqual([second.source, test.source]);
  });
  it('does not switch saved selection or install dependencies when all associated environments are broken', async () => {
    const test = setup(); responses(true); test.manager.useLocal({ directory: test.directory }); await test.manager.settled();
    const previous = fs.readFileSync(path.join(test.settings, 'comfyui-local.json'), 'utf8');
    const other = setup(); calls.run.mockResolvedValue({ stdout: '{"missing":["torch","numpy"]}', stderr: '' }); calls.launch.mockClear();
    test.manager.useLocal({ directory: other.directory });
    const state = await test.manager.settled(); expect(state.phase).toBe('failed'); expect(state.message).toContain('torch'); expect(calls.launch).not.toHaveBeenCalled();
    expect(fs.readFileSync(path.join(test.settings, 'comfyui-local.json'), 'utf8')).toBe(previous);
  });
});
