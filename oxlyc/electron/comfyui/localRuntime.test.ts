import { afterEach, describe, expect, it } from 'vitest';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { parse } from 'yaml';
import { inspectLocalRuntime } from './localRuntimePaths';
import { writeSharedModelPaths } from './localRuntime';
import { matchesLaunch, startupFailureMessage } from './runtimeLauncher';
import { ComfyRuntimeManager } from './runtimeManager';
import type { LocalRuntimeBinding } from './runtimeContract';
import { reserveRuntimePort } from './runtimePortLease';

const roots: string[] = [];
const root = () => { const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'comfy-local-')); roots.push(dir); return dir; };
const put = (file: string, text = 'fixture') => { fs.mkdirSync(path.dirname(file), { recursive: true }); fs.writeFileSync(file, text); };
const core = (dir: string) => { put(path.join(dir, 'main.py')); put(path.join(dir, 'comfy', 'cli_args.py')); fs.mkdirSync(path.join(dir, 'models')); return dir; };
afterEach(() => { for (const dir of roots.splice(0)) fs.rmSync(dir, { recursive: true, force: true }); });
describe('select an existing ComfyUI directory', () => {
  it('explains a missing dependency from the current launch without reusing an old failure', () => {
    const file = path.join(root(), 'backend.log');
    put(file, "[Oxlyc launch]\nModuleNotFoundError: No module named 'comfy_kitchen.int8_decode'\n");
    expect(startupFailureMessage(file)).toContain('配套 Python 缺少模块 comfy_kitchen.int8_decode');
    fs.appendFileSync(file, '[Oxlyc launch]\nnew launch failed for another reason');
    expect(startupFailureMessage(file)).not.toContain('int8_decode');
    expect(startupFailureMessage(file)).toContain(file);
  });
  it('gives concurrent slow startups different ports before either backend has bound its socket', async () => {
    const leases = root();
    const [first, second] = await Promise.all([reserveRuntimePort(32000, leases), reserveRuntimePort(32000, leases)]);
    try { expect(first.port).not.toBe(second.port); }
    finally { first.release(); second.release(); }
    expect(fs.readdirSync(leases)).toEqual([]);
  });
  it('recognizes a portable root or its nested ComfyUI folder', () => {
    const folder = root(), source = core(path.join(folder, 'ComfyUI')), python = path.join(folder, 'python_embeded', 'python.exe'); put(python);
    for (const selected of [folder, source]) expect(inspectLocalRuntime(selected)).toMatchObject({ directory: source, python, layout: 'Windows 便携版', models: [path.join(source, 'models')] });
  });
  it('finds a local venv without falling back to global Python', () => {
    const source = core(root()); expect(inspectLocalRuntime(source).python).toBeNull();
    const python = path.join(source, '.venv', process.platform === 'win32' ? 'Scripts/python.exe' : 'bin/python'); put(python);
    expect(inspectLocalRuntime(source).python).toBe(python);
  });
  it('accepts an explicit Python from another environment', () => {
    const source = core(root()), python = path.join(root(), 'python.exe'); put(python);
    expect(inspectLocalRuntime(source, python).python).toBe(python);
    const bat = path.join(root(), 'start.bat'); put(bat);
    expect(() => inspectLocalRuntime(source, bat)).toThrow('可执行文件');
  });
  it('resolves a split MiniMax environment from the selected home, including shared model folders', () => {
    const home = root(), control = path.join(home, '.hub', 'plugin-data', 'comfyui');
    const source = core(path.join(control, 'backend', 'fixture-v1', 'ComfyUI'));
    const python = path.join(home, '.hub-c', 'fixture-v1', 'Scripts', 'python.exe'); put(python);
    const models = path.join(control, 'userdata', 'models'); fs.mkdirSync(models, { recursive: true });
    put(path.join(control, 'backend', 'current.json'), JSON.stringify({ directory: 'fixture-v1' }));
    for (const selected of [source, control]) expect(inspectLocalRuntime(selected)).toMatchObject({ directory: source, python, layout: 'MiniMax 后端', models: [models, path.join(source, 'models')] });
  });
  it('does not treat models or a download folder as an installation', () => {
    expect(() => inspectLocalRuntime(root())).toThrow('没有 ComfyUI');
    expect(() => inspectLocalRuntime('relative')).toThrow('本地安装目录');
  });
  it('writes model references only to Oxlyc data, mapping legacy names without loading custom nodes by default', () => {
    const source = core(root()), models = path.join(source, 'models'), data = root();
    for (const name of ['clip', 'text_encoders', 'unet', 'custom_nodes', 'detection']) put(path.join(models, name, 'keep.bin'), 'original');
    const binding = { directory: source, root: data, models: [models], customNodes: false, modelRootReset: true } as LocalRuntimeBinding;
    const yaml = parse(fs.readFileSync(writeSharedModelPaths(binding), 'utf8'));
    expect(yaml.source_models_0.text_encoders).toContain(path.join(models, 'clip'));
    expect(yaml.source_models_0.diffusion_models).toBe(path.join(models, 'unet'));
    expect(yaml.source_models_0.detection).toBe(path.join(models, 'detection'));
    expect(yaml.oxlyc_runtime.models_root).toBe(path.join(data, 'data', 'models'));
    expect(fs.statSync(path.join(data, 'data', 'models', 'detection')).isDirectory()).toBe(true);
    expect(yaml.source_models_0.custom_nodes).toBeUndefined(); expect(yaml.source_extensions).toBeUndefined();
    expect(fs.readFileSync(path.join(models, 'clip', 'keep.bin'), 'utf8')).toBe('original');
    expect(fs.existsSync(path.join(source, 'model-paths.yaml'))).toBe(false);
  });
  it('recognizes only a process using both the selected source and our independent data', () => {
    const directory = core(root()), owned = root();
    expect(matchesLaunch({ root: owned, directory }, [path.join(directory, 'main.py'), '--base-directory', path.join(directory, 'userdata')])).toBe(false);
    expect(matchesLaunch({ root: owned, directory }, [path.join(directory, 'main.py'), '--base-directory', path.join(owned, 'data')])).toBe(true);
  });
  it('preserves the saved selection when a newly chosen installation has no Python', async () => {
    const settings = root(), source = core(root()); const original = JSON.stringify({ note: 'previous selection must survive' });
    put(path.join(settings, 'comfyui-local.json'), original);
    const manager = new ComfyRuntimeManager(settings, root()); manager.useLocal({ directory: source });
    expect((await manager.settled()).phase).toBe('failed');
    expect(fs.readFileSync(path.join(settings, 'comfyui-local.json'), 'utf8')).toBe(original);
    expect(fs.existsSync(path.join(source, 'data'))).toBe(false);
  });
});
