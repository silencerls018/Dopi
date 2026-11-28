import { uiText } from '../i18n/uiText'
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { stringify } from 'yaml';
import { writeJsonFileAtomic } from '../jsonFile';
import { inspectLocalRuntime } from './localRuntimePaths';
import { freePort, probeRuntime, runtimeEnvironment } from './runtimeProcess';
import { launchComfyRuntime, matchesLaunch } from './runtimeLauncher';
import type { LocalRuntimeBinding, LocalRuntimeRequest, RuntimeState } from './runtimeContract';
import { readRuntimeHints } from './runtimeRegistry';
import { localPathKey, readLocalJson } from './localRuntimeFiles';
import { runtimeServiceSpecs } from './runtimeServices';
import { ensureRuntimeDependencies } from './localRuntimeDependencies';

function dataRoot(settings: string, directory: string, python: string, mode: string, customNodes: boolean): string {
  const key = crypto.createHash('sha256').update(JSON.stringify([directory, python, mode, customNodes])).digest('hex').slice(0, 20);
  return path.join(settings, 'comfyui-local', key);
}
export function readLocalBinding(settings: string): LocalRuntimeBinding | null {
  try {
    const value = JSON.parse(fs.readFileSync(path.join(settings, 'comfyui-local.json'), 'utf8')) as LocalRuntimeBinding;
    if (value.schema !== 1 || !path.isAbsolute(value.directory) || !path.isAbsolute(value.python) || !['auto', 'cpu', 'directml'].includes(value.mode)
      || typeof value.customNodes !== 'boolean' || !Number.isInteger(value.port) || value.port < 1024 || value.port > 65535
      || value.root !== dataRoot(settings, value.directory, value.python, value.mode, value.customNodes)) return null;
    return value;
  } catch { return null; }
}
export async function validateLocalPython(directory: string, python: string, root: string, signal: AbortSignal): Promise<{ help: string; autoMode: 'auto' | 'cpu' | 'directml' }> {
  const run = promisify(execFile), env = { ...runtimeEnvironment(root, python), PYTHONDONTWRITEBYTECODE: '1' };
  fs.mkdirSync(path.join(root, 'data', 'temp'), { recursive: true });
  // Checking only module specs avoids loading a model or initializing a GPU during validation.
  const script = 'import importlib.util,json,sys; print(json.dumps({"version":sys.version,"missing":[m for m in ["torch","aiohttp","yaml","PIL","numpy"] if importlib.util.find_spec(m) is None]}))';
  try {
    const result = await run(python, ['-I', '-B', '-c', script], { cwd: root, env, windowsHide: true, timeout: 30_000, signal, maxBuffer: 1024 ** 2 });
    const probe = JSON.parse(result.stdout.trim()) as { missing: string[] };
    if (probe.missing.length) throw new Error('配套环境缺少 ' + probe.missing.join(', ') + '；请修复原安装，或使用 Dopi 独立安装');
    const help = await run(python, ['-B', '-s', path.join(directory, 'main.py'), '--help'], { cwd: root, env, windowsHide: true, timeout: 30_000, signal, maxBuffer: 2 * 1024 ** 2 });
    for (const flag of ['--base-directory', '--user-directory', '--input-directory', '--output-directory', '--temp-directory', '--extra-model-paths-config', '--disable-all-custom-nodes'])
      if (!help.stdout.includes(flag)) throw new Error(`此 ComfyUI 不支持 ${flag}，无法安全隔离数据，请升级原环境或连接其已运行的服务`);
    // Check the selected environment, not merely the host GPU: a CPU-only torch must get --cpu.
    const devices = await run(python, ['-I', '-B', '-c', 'import torch,json\nnative=torch.cuda.is_available() or bool(getattr(torch.backends,"mps",None) and torch.backends.mps.is_available())\ndirectml=False\nif not native:\n try:\n  import torch_directml\n  directml=torch_directml.is_available()\n except Exception: pass\nprint(json.dumps({"native":native,"directml":directml}))'],
      { cwd: root, env, windowsHide: true, timeout: 30_000, signal, maxBuffer: 1024 ** 2 });
    const device = JSON.parse(devices.stdout.trim().split(/\r?\n/).at(-1)!) as { native: boolean; directml: boolean };
    return { help: help.stdout, autoMode: device.native ? 'auto' : process.platform === 'win32' && device.directml && help.stdout.includes('--directml') ? 'directml' : 'cpu' };
  } catch (error) {
    signal.throwIfAborted();
    throw new Error('已有环境校验未通过：' + (error as Error).message, { cause: error });
  }
}
function rememberLocalBinding(settings: string, binding: LocalRuntimeBinding): void {
  writeJsonFileAtomic(path.join(settings, 'comfyui-local.json'), binding);
  const history = readLocalJson(path.join(settings, 'comfyui-local-installations.json'));
  const rest = (Array.isArray(history) ? history : []).filter((item): item is { directory: string; python: string } => !!item && typeof item === 'object' && 'directory' in item && typeof item.directory === 'string'
    && localPathKey(item.directory) !== localPathKey(binding.directory)).slice(0, 99);
  writeJsonFileAtomic(path.join(settings, 'comfyui-local-installations.json'), [{ directory: binding.directory, python: binding.python }, ...rest]);
}
export function writeSharedModelPaths(binding: LocalRuntimeBinding): string {
  const config: Record<string, unknown> = {};
  // Some bundles reset every category from a cwd-relative models_root after --base-directory.
  // Restore the owned default root first, then add the original absolute model/plugin references below.
  if (binding.modelRootReset) config.oxlyc_runtime = { models_root: path.join(binding.root, 'data', 'models') };
  const ensureCategory = (key: string) => {
    if (/^[\w-]+$/.test(key)) fs.mkdirSync(path.join(binding.root, 'data', 'models', key), { recursive: true });
  };
  for (const [index, modelRoot] of binding.models.entries()) {
    // Discover actual model categories instead of a short whitelist that silently loses newer node types.
    const folders: Record<string, string> = {};
    for (const item of fs.readdirSync(modelRoot, { withFileTypes: true })) {
      if ((!item.isDirectory() && !item.isSymbolicLink()) || !/^[\w-]+$/.test(item.name) || ['custom_nodes', 'base_path', 'is_default'].includes(item.name)) continue;
      const key = item.name === 'clip' ? 'text_encoders' : item.name === 'unet' ? 'diffusion_models' : item.name === 't2i_adapter' ? 'controlnet' : item.name;
      ensureCategory(key);
      const value = path.join(modelRoot, item.name); folders[key] = folders[key] ? folders[key] + '\n' + value : value;
    }
    config['source_models_' + index] = folders;
  }
  for (const [index, group] of (binding.modelPathGroups || []).entries()) {
    for (const key of Object.keys(group.paths)) ensureCategory(key);
    const entries = Object.fromEntries(Object.entries(group.paths).map(([key, paths]) => [key, paths.join('\n')]));
    config['source_config_' + index] = { ...entries, is_default: group.isDefault };
  }
  if (binding.customNodes) {
    const dirs = binding.customNodePaths || [path.join(binding.directory, 'custom_nodes')];
    config.source_extensions = { custom_nodes: [...new Set(dirs.filter(dir => fs.existsSync(dir)))].join('\n') };
  }
  const file = path.join(binding.root, 'model-paths.yaml');
  fs.writeFileSync(file, stringify(config), 'utf8'); return file;
}
export async function startLocalRuntime(settings: string, request: LocalRuntimeRequest | undefined, signal: AbortSignal, update: (state: RuntimeState) => void, lock: (root: string) => () => void): Promise<void> {
  const previous = readLocalBinding(settings);
  const input = request || previous;
  if (!input) throw new Error('请先选择本机已有的 ComfyUI 目录');
  const candidate = inspectLocalRuntime(input.directory, input.python || undefined, readRuntimeHints(settings));
  if (!candidate.python) throw new Error('已找到 ComfyUI，但未找到与它关联的 Python。请选择完整安装包的根目录；环境缺失时可修复原安装或使用独立安装。特殊环境可在高级设置中指定。');
  const mode = input.mode || 'auto', customNodes = input.customNodes !== false;
  if (!['auto', 'cpu', 'directml'].includes(mode)) throw new Error('未知的本地运行方式');
  const errors: string[] = [];
  for (const python of candidate.pythonCandidates || [candidate.python]) {
  signal.throwIfAborted();
  const root = dataRoot(settings, candidate.directory, python, mode, customNodes);
  // Own data must never land inside the selected code, Python environment or any source model directory.
  for (const source of [candidate.directory, path.dirname(python), ...candidate.models]) {
    const relative = path.relative(source, root);
    if (!relative || (!relative.startsWith('..') && !path.isAbsolute(relative))) throw new Error('Dopi 数据目录不能位于原 ComfyUI 环境内');
  }
  fs.mkdirSync(root, { recursive: true }); const unlock = lock(root);
  try {
    update({ phase: 'starting', message: uiText('checkingExistingComfyuiAndPythonInstallations'), root });
    const binding: LocalRuntimeBinding = { ...candidate, schema: 1, python, root, port: previous?.root === root ? previous.port : 28188, mode, customNodes, customNodesConfigured: true };
    const recorded = runtimeServiceSpecs(settings, null, previous).find(spec => localPathKey(spec.root) === localPathKey(root));
    const ports = new Set([binding.port, ...(recorded ? [recorded.port] : [])]);
    let existing: Awaited<ReturnType<typeof probeRuntime>> = null;
    for (const port of ports) {
      const stats = await probeRuntime(`http://127.0.0.1:${port}`);
      if (stats && matchesLaunch(recorded || { root, directory: binding.directory }, stats.argv)) {
        existing = stats; binding.port = port;
        break;
      }
    }
    if (existing) {
      rememberLocalBinding(settings, binding);
      update({ phase: 'ready', message: uiText('localEnvironmentReady', { value1: existing.version }), root, baseUrl: `http://127.0.0.1:${binding.port}` }); return;
    }
    let validation: Awaited<ReturnType<typeof validateLocalPython>>;
    try {
      await ensureRuntimeDependencies(binding, root, signal);
      validation = await validateLocalPython(binding.directory, binding.python, root, signal);
    }
    catch (error) { signal.throwIfAborted(); errors.push(`${python}：${(error as Error).message}`); continue; }
    const { help, autoMode } = validation;
    const effectiveMode = mode === 'auto' ? autoMode : mode;
    const modelConfig = writeSharedModelPaths(binding);
    const extraArgs = ['--extra-model-paths-config', modelConfig];
    if (!customNodes) extraArgs.push('--disable-all-custom-nodes');
    if (effectiveMode === 'cpu') extraArgs.push('--cpu');
    if (effectiveMode === 'directml') {
      if (!help.includes('--directml')) throw new Error('此 ComfyUI 不支持 DirectML，请改用自动或 CPU 模式');
      extraArgs.push('--directml');
    }
    binding.port = await freePort(binding.port);
    binding.port = await launchComfyRuntime({ ...binding, extraArgs, database: help.includes('--database-url') }, signal, update);
    rememberLocalBinding(settings, binding);
    return;
  } finally { unlock(); }
  }
  throw new Error('未找到可用的配套环境。未自动安装依赖，也未切换已有配置。\n' + errors.join('\n'));
}
