import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import { afterEach, describe, expect, it } from 'vitest';
import { parse } from 'yaml';
import { inspectLocalRuntime } from './localRuntimePaths';
import { writeSharedModelPaths } from './localRuntime';

const roots: string[] = [];
afterEach(() => { for (const root of roots.splice(0)) fs.rmSync(root, { recursive: true, force: true }); });
function fixture(simpai = false) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'oxlyc-asset-paths-')); roots.push(root);
  const core = path.join(root, 'drive F', '安装 A', ...(simpai ? ['SimpAI_Studio', 'comfy'] : ['ComfyUI']));
  const write = (name: string, text = '') => { const file = path.resolve(core, name); fs.mkdirSync(path.dirname(file), { recursive: true }); fs.writeFileSync(file, text); return file; };
  write('main.py'); write('comfy/cli_args.py'); write(simpai ? '../../python_embeded/python.exe' : '../python_embeded/python.exe');
  return { root, core, write };
}
describe('reuse the selected environment model and extension declarations', () => {
  it('preserves standard YAML relative paths, multiline paths, base_path and priority without rewriting the source', () => {
    const { core, root, write } = fixture();
    const text = 'shared:\n  base_path: ../共享模型\n  is_default: true\n  checkpoints: |\n    主模型\n    其他模型\n  text_encoders: clip\n  custom_nodes: ../插件集\n';
    const config = write('extra_model_paths.yaml', text); write('../插件集/example/__init__.py');
    const candidate = inspectLocalRuntime(core);
    expect(candidate.customNodeCount).toBe(1);
    expect(candidate.customNodePaths).toContain(path.resolve(core, '../插件集'));
    expect(candidate.modelPathGroups?.[0]).toMatchObject({ isDefault: true, paths: { checkpoints: [path.resolve(core, '../共享模型/主模型'), path.resolve(core, '../共享模型/其他模型')] } });
    const owned = path.join(root, 'owned'); fs.mkdirSync(owned);
    const result = parse(fs.readFileSync(writeSharedModelPaths({ ...candidate, schema: 1, python: candidate.python!, root: owned, port: 32188, mode: 'auto', customNodes: true }), 'utf8'));
    expect(result.source_config_0.is_default).toBe(true); expect(result.source_extensions.custom_nodes).toContain('插件集');
    expect(fs.readFileSync(config, 'utf8')).toBe(text);
  });
  it('honors the bundle loader parent-relative convention without applying it to ordinary ComfyUI', () => {
    const { core, write } = fixture(true);
    write('utils/extra_config.py', "y = os.path.join('../', y)");
    write('extra_model_paths.yaml', 'bundle:\n  checkpoints: ../../SimpleModels/checkpoints\n  custom_nodes: comfy/custom_nodes\n');
    write('custom_nodes/installed/__init__.py'); write('custom_nodes/ignored.disabled/__init__.py');
    const value = inspectLocalRuntime(core);
    expect(value.modelPathGroups?.[0].paths.checkpoints).toEqual([path.resolve(core, '../../../SimpleModels/checkpoints')]);
    expect(value.customNodePaths).toEqual([path.join(core, 'custom_nodes')]); expect(value.customNodeCount).toBe(1);
  });
  it('does not infer unrelated plugins from shared model parents, and core mode omits declared plugins', () => {
    const { root, core, write } = fixture();
    write('custom_nodes/owned/__init__.py'); write('models/checkpoints/file.safetensors', 'unchanged model');
    write('../custom_nodes/foreign/__init__.py');
    const candidate = inspectLocalRuntime(core); expect(candidate.customNodeCount).toBe(1);
    const owned = path.join(root, 'owned'); fs.mkdirSync(owned);
    const result = parse(fs.readFileSync(writeSharedModelPaths({ ...candidate, schema: 1, python: candidate.python!, root: owned, port: 32188, mode: 'auto', customNodes: false }), 'utf8'));
    expect(result.source_extensions).toBeUndefined();
    expect(fs.readFileSync(path.join(core, 'models/checkpoints/file.safetensors'), 'utf8')).toBe('unchanged model');
  });
  it('reports malformed config and keeps other independent installations separate', () => {
    const first = fixture(), second = fixture(); first.write('extra_model_paths.yaml', 'not: [valid');
    second.write('extra_model_paths.yaml', 'my_models:\n  loras: special_loras\n');
    expect(inspectLocalRuntime(first.core).pathWarnings).toHaveLength(1);
    const b = inspectLocalRuntime(second.core); expect(b.pathWarnings).toEqual([]);
    expect(b.modelPathGroups?.[0].paths.loras).toEqual([path.join(second.core, 'special_loras')]);
  });
});
