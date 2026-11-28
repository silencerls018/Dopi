import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { writeJsonFileAtomic } from '../../electron/jsonFile';
import { runtimeEnvironment } from '../../electron/comfyui/runtimeProcess';
import type { LocalRuntimeBinding, RuntimeState } from '../../electron/comfyui/runtimeContract';

type Entry = { source: string; relative: string; bytes: number; modified: number };
export type RuntimeCopy = { directory: string; python: string; customNodePaths: string[] };
const inside = (root: string, file: string) => { const rel = path.relative(root, file); return rel === '' || (!rel.startsWith('..' + path.sep) && rel !== '..' && !path.isAbsolute(rel)); };
const skipped = new Set(['.git', '__pycache__', '.pytest_cache', '.mypy_cache']);
const dataFolders = new Set(['models', 'input', 'output', 'user', 'userdata', 'temp', 'cache', 'custom_nodes', '.venv', 'venv', 'env', 'python', 'python_embeded', 'python_embedded']);

/** Materialize files, never junction/hardlink writable code or site-packages back to the source. */
export async function prepareRuntimeCopy(binding: LocalRuntimeBinding, signal: AbortSignal, update: (state: RuntimeState) => void): Promise<RuntimeCopy> {
  const pythonHome = /^(scripts|bin)$/i.test(path.basename(path.dirname(binding.python))) ? path.dirname(path.dirname(binding.python)) : path.dirname(binding.python);
  const entries: Entry[] = [];
  let lastUpdate = 0;
  const progress = (message: string, received?: number, total?: number) => {
    if (Date.now() - lastUpdate > 500 || received === total) { update({ phase: 'installing', message, root: binding.root, received, total }); lastUpdate = Date.now(); }
  };
  const scan = async (source: string, relative: string, kind: 'core' | 'python' | 'plugins', ancestors = new Set<string>(), depth = 0): Promise<void> => {
    signal.throwIfAborted();
    const real = await fs.promises.realpath(source), stat = await fs.promises.stat(source);
    if (stat.isDirectory()) {
      if (ancestors.has(real) || depth > 80) throw new Error('环境目录存在循环链接，无法创建独立副本：' + source);
      const next = new Set([...ancestors, real]);
      const children = await fs.promises.readdir(source, { withFileTypes: true });
      const files = children.filter(entry => entry.isFile());
      for (let offset = 0; offset < files.length; offset += 32) await Promise.all(files.slice(offset, offset + 32).map(async entry => {
        signal.throwIfAborted();
        if ((kind === 'core' && depth === 0 && entry.name === 'extra_model_paths.yaml') || (kind === 'python' && /^pip(?:\d+(?:\.\d+)?)?\.exe$/i.test(entry.name))) return;
        const file = path.join(source, entry.name), current = await fs.promises.stat(file);
        entries.push({ source: file, relative: path.join(relative, entry.name), bytes: current.size, modified: current.mtimeMs });
      }));
      for (const entry of children.filter(entry => !entry.isFile())) {
        if (skipped.has(entry.name) || (kind === 'core' && depth === 0 && (dataFolders.has(entry.name) || entry.name === 'extra_model_paths.yaml'))) continue;
        // Windows pip console launchers embed the original interpreter path. Use our .cmd shims instead.
        if (kind === 'python' && /^pip(?:\d+(?:\.\d+)?)?\.exe$/i.test(entry.name)) continue;
        await scan(path.join(source, entry.name), path.join(relative, entry.name), kind, next, depth + 1);
      }
    } else if (stat.isFile()) entries.push({ source, relative, bytes: stat.size, modified: stat.mtimeMs });
    progress(`正在检查独立运行副本（${entries.length} 个文件）`);
  };
  await scan(pythonHome, 'python', 'python');
  await scan(binding.directory, 'ComfyUI', 'core');
  const nodeRelatives: string[] = [];
  if (binding.customNodes) for (const [index, folder] of (binding.customNodePaths || []).entries()) {
    const relative = inside(binding.directory, folder) && path.relative(binding.directory, folder) === 'custom_nodes' ? 'ComfyUI/custom_nodes' : `extensions/${index}`;
    nodeRelatives.push(relative); await scan(folder, relative, 'plugins');
  }
  entries.sort((a, b) => a.relative.localeCompare(b.relative));
  const fingerprint = crypto.createHash('sha256').update(JSON.stringify([2, binding.directory, binding.python, entries])).digest('hex').slice(0, 20);
  const destination = path.join(binding.root, 'copies', fingerprint);
  const result: RuntimeCopy = { directory: path.join(destination, 'ComfyUI'), python: path.join(destination, 'python', path.relative(pythonHome, binding.python)), customNodePaths: nodeRelatives.map(folder => path.join(destination, folder)) };
  const marker = path.join(destination, 'complete.json');
  try {
    const saved = JSON.parse(await fs.promises.readFile(marker, 'utf8'));
    if (saved.fingerprint === fingerprint && saved.owner === 'oxlyc-runtime-copy' && fs.existsSync(result.python) && fs.existsSync(path.join(result.directory, 'main.py'))) return result;
  } catch { /* A cancelled or failed copy is not a usable runtime. */ }
  const total = entries.reduce((sum, entry) => sum + entry.bytes, 0);
  const disk = await fs.promises.statfs(binding.root);
  if (disk.bavail * disk.bsize < total + 1024 ** 3) throw new Error(`独立运行副本需要 ${(total / 1024 ** 3).toFixed(1)} GiB，当前空间不足。模型无需复制，可直接连接原环境已启动的服务。`);
  await fs.promises.mkdir(destination, { recursive: true });
  for (let ancestor = destination; inside(binding.root, ancestor); ancestor = path.dirname(ancestor))
    if ((await fs.promises.lstat(ancestor)).isSymbolicLink()) throw new Error('运行副本目录不能是链接');
  let cursor = 0, received = 0, failure: unknown;
  const workers = await Promise.allSettled(Array.from({ length: 8 }, async () => {
    try { while (cursor < entries.length && !failure) {
      signal.throwIfAborted(); const entry = entries[cursor++], target = path.join(destination, entry.relative);
      await fs.promises.mkdir(path.dirname(target), { recursive: true });
      // No in-place overwrite: even an interrupted candidate never writes through an unexpected file link.
      const temporary = target + '.oxlyc-copy-' + crypto.randomUUID();
      await fs.promises.copyFile(entry.source, temporary, fs.constants.COPYFILE_EXCL);
      const current = await fs.promises.stat(entry.source);
      if (current.size !== entry.bytes || current.mtimeMs !== entry.modified) throw new Error('原环境正在更新，请更新完成后重新启动：' + entry.source);
      await fs.promises.rename(temporary, target);
      received += entry.bytes; progress('正在复制 Python 和插件，模型仍从原目录读取', received, total);
    } } catch (error) { failure = error; throw error; }
  }));
  for (const worker of workers) if (worker.status === 'rejected') throw worker.reason;
  signal.throwIfAborted();
  // Relocate explicit search paths; an editable install pointing elsewhere requires its own environment.
  for (const entry of entries.filter(item => item.relative.startsWith('python' + path.sep)
    && ((path.dirname(item.relative) === 'python' && /\._pth$/i.test(item.relative))
      || (path.basename(path.dirname(item.relative)).toLowerCase() === 'site-packages' && /(?:\.pth|\.egg-link)$/i.test(item.relative))))) {
    const target = path.join(destination, entry.relative), text = await fs.promises.readFile(target, 'utf8');
    const fixed = text.split(/\r?\n/).map(line => {
      if (!line.trim() || line.startsWith('#') || /^import\s/.test(line)) return line;
      const resolved = path.resolve(path.dirname(entry.source), line.trim());
      if (!inside(pythonHome, resolved)) throw new Error('Python 含有外部可编辑依赖，无法安全复制：' + entry.source + '。请连接原环境已运行的服务。');
      return path.relative(path.dirname(target), path.join(destination, 'python', path.relative(pythonHome, resolved))) || '.';
    }).join('\n');
    await fs.promises.writeFile(target, fixed);
  }
  const cfg = path.join(destination, 'python', 'pyvenv.cfg');
  if (fs.existsSync(cfg)) await fs.promises.writeFile(cfg, (await fs.promises.readFile(cfg, 'utf8')).replace(/include-system-site-packages\s*=\s*true/gi, 'include-system-site-packages = false'));
  if (process.platform === 'win32') {
    const scripts = path.join(destination, 'python', 'Scripts'); await fs.promises.mkdir(scripts, { recursive: true });
    for (const name of ['pip', 'pip3']) await fs.promises.writeFile(path.join(scripts, name + '.cmd'), `@echo off\r\n"${result.python}" -m pip %*\r\n`);
  }
  await fs.promises.mkdir(path.join(result.directory, 'custom_nodes'), { recursive: true });
  writeJsonFileAtomic(marker, { owner: 'oxlyc-runtime-copy', fingerprint, sourceDirectory: binding.directory, sourcePython: binding.python, bytes: total });
  return result;
}

export async function validateRuntimeCopy(copy: RuntimeCopy, root: string, signal: AbortSignal): Promise<void> {
  const script = 'import json,sys,sysconfig;print(json.dumps({"executable":sys.executable,"purelib":sysconfig.get_path("purelib"),"platlib":sysconfig.get_path("platlib")}))';
  const { stdout } = await promisify(execFile)(copy.python, ['-I', '-B', '-c', script], { cwd: root, env: runtimeEnvironment(root, copy.python), windowsHide: true, signal, timeout: 30_000 });
  const probe = JSON.parse(stdout.trim());
  const home = /^(scripts|bin)$/i.test(path.basename(path.dirname(copy.python))) ? path.dirname(path.dirname(copy.python)) : path.dirname(copy.python);
  if (![probe.executable, probe.purelib, probe.platlib].every(file => typeof file === 'string' && inside(home, file))) throw new Error('复制后的 Python 仍指向外部环境，已阻止启动以保护原安装');
}
