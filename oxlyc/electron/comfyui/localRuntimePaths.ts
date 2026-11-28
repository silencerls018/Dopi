import path from 'node:path';
import type { LocalRuntimeCandidate } from './runtimeContract';
import { cleanLocalDirectory, isFile, localPathKey, readLocalJson, uniqueExistingPaths } from './localRuntimeFiles';
import { readRuntimeHints, type RuntimeHint } from './runtimeRegistry';
import { inspectRuntimeAssets } from './localRuntimeAssets';

function pointerCores(root: string): string[] {
  const result: string[] = [];
  const mini = readLocalJson(path.join(root, 'backend', 'current.json')) as { directory?: string; version?: string } | null;
  const id = mini?.directory || mini?.version;
  if (id && /^[\w.-]+$/.test(id) && id !== '..') result.push(path.join(root, 'backend', id, 'ComfyUI'));
  const owned = readLocalJson(path.join(root, 'current.json')) as { owner?: string; release?: string } | null;
  if (owned?.owner === 'oxlyc-comfyui' && /^[a-f0-9-]{8,40}$/.test(owned.release || '')) result.push(path.join(root, 'r', owned.release!, 'comfyui-backend', 'ComfyUI'));
  return result;
}
export function findLocalCores(selected: string): string[] {
  const root = cleanLocalDirectory(selected);
  const direct = [root, path.join(root, 'ComfyUI'), path.join(root, 'comfy'), path.join(root, 'SimpAI_Studio', 'comfy'),
    path.join(root, 'comfyui-backend', 'ComfyUI'), path.join(root, 'resources', 'ComfyUI'), ...pointerCores(root)];
  return uniqueExistingPaths(direct.filter(item => isFile(path.join(item, 'main.py')) && isFile(path.join(item, 'comfy', 'cli_args.py'))), 'directory');
}
export function inspectLocalRuntime(selected: string, explicitPython?: string, hints: RuntimeHint[] = readRuntimeHints()): LocalRuntimeCandidate {
  const root = cleanLocalDirectory(selected);
  const associated = hints.filter(item => localPathKey(item.directory) === localPathKey(root) || item.core && localPathKey(item.core) === localPathKey(root));
  const cores = uniqueExistingPaths([...findLocalCores(root), ...associated.flatMap(item => item.core ? findLocalCores(item.core) : [])], 'directory');
  if (cores.length > 1) throw new Error('此目录有多个 ComfyUI，请选择其中一个安装目录：' + cores.join('；'));
  if (!cores.length) throw new Error('此目录没有 ComfyUI 主程序，请选择完整安装包所在目录');
  const source = cores[0], parent = path.dirname(source), grandparent = path.dirname(parent);
  const candidates: string[] = associated.flatMap(item => item.python && isFile(item.python) ? [item.python] : []);
  let models = [path.join(source, 'models')], layout = '本地安装', installationRoot = source;
  const venv = (base: string) => {
    for (const env of ['.venv', 'venv', 'env']) for (const executable of process.platform === 'win32' ? ['Scripts/python.exe'] : ['bin/python', 'bin/python3'])
      candidates.push(path.join(base, env, executable));
  };
  const portable = (base: string) => {
    for (const env of ['python_embeded', 'python_embedded', 'python']) candidates.push(path.join(base, env, 'python.exe'));
  };
  if (path.basename(parent).toLowerCase() === 'simpai_studio' && path.basename(source).toLowerCase() === 'comfy') {
    layout = 'SimpAI 整合包'; installationRoot = grandparent; portable(grandparent);
    for (const base of [parent, grandparent, path.dirname(grandparent)]) models.push(path.join(base, 'SimpleModels'));
  }
  if (path.basename(grandparent).toLowerCase() === 'backend') {
    const control = path.dirname(grandparent), home = path.resolve(control, '..', '..', '..');
    if (path.basename(control).toLowerCase() === 'comfyui' && path.basename(path.dirname(control)).toLowerCase() === 'plugin-data'
      && path.basename(path.dirname(path.dirname(control))).toLowerCase() === '.hub') {
      layout = 'MiniMax 后端'; installationRoot = control;
      candidates.push(path.join(home, '.hub-c', path.basename(parent), 'Scripts', 'python.exe'));
      models = [path.join(control, 'userdata', 'models'), ...models];
      const config = readLocalJson(path.join(control, 'model-paths.json')) as { directories?: unknown[] } | null;
      models.push(...(Array.isArray(config?.directories) ? config.directories : []).filter((item): item is string => typeof item === 'string' && path.isAbsolute(item)));
    }
  }
  venv(source); portable(source);
  // Match Python within this package, never an unrelated parent/drive-root virtual environment.
  if (parent !== path.parse(parent).root && /^(comfyui|comfy)$/i.test(path.basename(source))) {
    const before = candidates.length;
    portable(parent);
    // A package root explicitly selected by the user is also evidence of association.
    if (/comfy|portable/i.test(path.basename(parent)) || localPathKey(root) === localPathKey(parent)) venv(parent);
    candidates.push(path.join(parent, 'envs', 'default', process.platform === 'win32' ? 'Scripts/python.exe' : 'bin/python3'));
    if (candidates.slice(before).some(isFile) && installationRoot === source) installationRoot = parent;
    models.push(path.join(parent, 'models'));
  }
  if (path.basename(parent).toLowerCase() === 'comfyui-backend') { portable(grandparent); installationRoot = grandparent; }
  for (const item of associated) {
    models.push(...item.models || []);
    if (item.core && !item.remembered) { installationRoot = item.directory; layout = item.source || layout; }
  }
  let pythonCandidates = uniqueExistingPaths(candidates, 'file');
  if (explicitPython?.trim()) {
    const chosen = explicitPython.trim().replace(/^"(.*)"$/, '$1');
    if (!path.isAbsolute(chosen) || !isFile(chosen) || /\.(bat|cmd|ps1)$/i.test(chosen)) throw new Error('请选择有效的 Python 可执行文件，不要选择启动脚本');
    pythonCandidates = [path.resolve(chosen)];
  }
  const python = pythonCandidates[0] || null;
  if (layout === '本地安装' && candidates.some(item => /python_embed(?:d)?ed/i.test(item) && isFile(item))) layout = 'Windows 便携版';
  else if (layout === '本地安装' && python && /[\\/](?:\.venv|venv|env)[\\/]/i.test(python)) layout = 'Python 虚拟环境';
  const candidate = { directory: source, python, pythonCandidates, installationRoot, models: uniqueExistingPaths(models, 'directory'), layout };
  return { ...candidate, ...inspectRuntimeAssets(candidate) };
}
