import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import { afterEach, describe, expect, it } from 'vitest';
import { prepareRuntimeCopy } from './comfyuiRuntimeCopy';
import { writeSharedModelPaths } from '../../electron/comfyui/localRuntime';
import { runtimeWorkflowSources } from '../../electron/comfyui/workflowLibrary';
import type { LocalRuntimeBinding } from '../../electron/comfyui/runtimeContract';

const roots: string[] = [];
afterEach(() => { for (const root of roots.splice(0)) fs.rmSync(root, { recursive: true, force: true }); });
function fixture() {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'comfy-copy-')); roots.push(root);
  const put = (relative: string, content = 'original') => { const file = path.join(root, relative); fs.mkdirSync(path.dirname(file), { recursive: true }); fs.writeFileSync(file, content); return file; };
  const python = put('source/python_embeded/python.exe');
  put('source/python_embeded/python313._pth', 'python313.zip\n.\nimport site');
  put('source/python_embeded/Lib/site-packages/fixture/__init__.py');
  put('source/python_embeded/Lib/site-packages/fixture/weights.pth', '\u0000binary weights are not a Python search path');
  const directory = path.dirname(put('source/ComfyUI/main.py'));
  put('source/ComfyUI/comfy/cli_args.py'); put('source/ComfyUI/custom_nodes/a/__init__.py'); put('source/ComfyUI/custom_nodes/a/settings.json');
  put('source/ComfyUI/models/checkpoints/model.safetensors'); put('source/ComfyUI/user/default/workflows/keep.json', '{"nodes":[]}');
  put('source/ComfyUI/extra_model_paths.yaml', 'original paths');
  const owned = path.join(root, 'owned'); fs.mkdirSync(owned);
  const binding: LocalRuntimeBinding = { directory, python, layout: 'Windows 便携版', models: [path.join(directory, 'models')], customNodePaths: [path.join(directory, 'custom_nodes')], root: owned, schema: 1, port: 28188, mode: 'cpu', customNodes: true };
  return { root, put, binding };
}
describe('independent code, Python and plugins with shared model references', () => {
  it('copies writable files, excludes user/model data and retains source workflow and stop identity', async () => {
    const { binding } = fixture(), copy = await prepareRuntimeCopy(binding, new AbortController().signal, () => {});
    expect(copy.python).not.toBe(binding.python);
    expect(fs.existsSync(path.join(copy.directory, 'models/checkpoints/model.safetensors'))).toBe(false);
    expect(fs.existsSync(path.join(copy.directory, 'extra_model_paths.yaml'))).toBe(false);
    fs.writeFileSync(copy.python, 'patched'); fs.writeFileSync(path.join(copy.customNodePaths[0], 'a/settings.json'), 'patched');
    expect(fs.readFileSync(binding.python, 'utf8')).toBe('original');
    expect(fs.readFileSync(path.join(binding.directory, 'custom_nodes/a/settings.json'), 'utf8')).toBe('original');
    const local = { ...binding, customNodePaths: copy.customNodePaths };
    const config = fs.readFileSync(writeSharedModelPaths(local), 'utf8');
    expect(config).toContain(copy.customNodePaths[0].replace(/\\/g, '\\'));
    expect(config).not.toContain(path.join(binding.directory, 'custom_nodes'));
    const spec = { ...binding, directory: copy.directory, python: copy.python, sourceDirectory: binding.directory, sourcePython: binding.python };
    expect(runtimeWorkflowSources(spec)[0].directory).toBe(path.join(binding.directory, 'user/default/workflows'));
  });
  it('reuses a completed copy but snapshots a changed source without overwriting the old copy', async () => {
    const { binding } = fixture(), signal = new AbortController().signal;
    const first = await prepareRuntimeCopy(binding, signal, () => {});
    fs.writeFileSync(path.join(first.directory, 'main.py'), 'local repair');
    expect(await prepareRuntimeCopy(binding, signal, () => {})).toEqual(first);
    fs.writeFileSync(path.join(binding.directory, 'main.py'), 'updated source');
    const second = await prepareRuntimeCopy(binding, signal, () => {});
    expect(second.directory).not.toBe(first.directory);
    expect(fs.readFileSync(path.join(first.directory, 'main.py'), 'utf8')).toBe('local repair');
  });
  it('does not publish cancelled copies and rejects external editable Python search paths', async () => {
    const { binding, put } = fixture(), cancelled = new AbortController(); cancelled.abort();
    await expect(prepareRuntimeCopy(binding, cancelled.signal, () => {})).rejects.toThrow();
    expect(fs.existsSync(path.join(binding.root, 'copies'))).toBe(false);
    put('source/python_embeded/Lib/site-packages/external.pth', path.dirname(binding.root));
    await expect(prepareRuntimeCopy(binding, new AbortController().signal, () => {})).rejects.toThrow('外部可编辑依赖');
    for (const dir of fs.readdirSync(path.join(binding.root, 'copies'))) expect(fs.existsSync(path.join(binding.root, 'copies', dir, 'complete.json'))).toBe(false);
  });
  it('materializes linked plugin folders without writes reaching the original target', async () => {
    const { binding, put, root } = fixture(); put('linked/__init__.py');
    fs.symlinkSync(path.join(root, 'linked'), path.join(binding.directory, 'custom_nodes/linked'), process.platform === 'win32' ? 'junction' : 'dir');
    const copy = await prepareRuntimeCopy(binding, new AbortController().signal, () => {});
    fs.writeFileSync(path.join(copy.customNodePaths[0], 'linked/__init__.py'), 'modified');
    expect(fs.readFileSync(path.join(root, 'linked/__init__.py'), 'utf8')).toBe('original');
    expect(fs.lstatSync(path.join(copy.customNodePaths[0], 'linked')).isSymbolicLink()).toBe(false);
  });
});
