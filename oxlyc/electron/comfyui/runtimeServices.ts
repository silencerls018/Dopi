import fs from 'node:fs';
import path from 'node:path';
import { readLocalJson, localPathKey } from './localRuntimeFiles';
import type { LaunchSpec } from './runtimeLauncher';
import type { LocalRuntimeBinding, RuntimeInstalled } from './runtimeContract';
import { writeJsonFileAtomic } from '../jsonFile';

function readSpec(root: string): LaunchSpec | null {
  const value = readLocalJson(path.join(root, 'runtime-process.json')) as LaunchSpec | null;
  const valid = (spec: LaunchSpec | null): spec is LaunchSpec => Boolean(spec && typeof spec.root === 'string' && localPathKey(spec.root) === localPathKey(root)
    && typeof spec.directory === 'string' && path.isAbsolute(spec.directory) && typeof spec.python === 'string' && path.isAbsolute(spec.python)
    && Number.isInteger(spec.port) && spec.port > 1023 && spec.port < 65536);
  if (valid(value)) return value;
  // Older releases wrote the exact launch command to this owned data directory, but no service receipt.
  // Read bounded metadata only; never execute or modify the original environment's launcher/configuration.
  try {
    const file = path.join(root, 'backend.log'), fd = fs.openSync(file, 'r');
    let text: string;
    try { const size = fs.fstatSync(fd).size, bytes = Buffer.alloc(Math.min(size, 1024 * 1024)); fs.readSync(fd, bytes, 0, bytes.length, Math.max(0, size - bytes.length)); text = bytes.toString('utf8'); }
    finally { fs.closeSync(fd); }
    for (const line of text.split(/\r?\n/).reverse()) {
      if (!line.startsWith('[Oxlyc launch] ')) continue;
      const record = JSON.parse(line.slice('[Oxlyc launch] '.length));
      const args: unknown[] = record.args;
      if (!Array.isArray(args)) continue;
      const data = args[args.indexOf('--base-directory') + 1];
      if (typeof data !== 'string' || localPathKey(data) !== localPathKey(path.join(root, 'data'))) continue;
      const spec = { root, directory: record.directory, python: record.python, port: Number(args[args.indexOf('--port') + 1]) };
      if (valid(spec)) return spec;
    }
  } catch { /* A missing/rotated receipt is not authority to stop a process. */ }
  return null;
}

export function rememberRuntimeRoot(settings: string, root: string): void {
  const file = path.join(settings, 'comfyui-service-roots.json'), value = readLocalJson(file);
  const roots = Array.isArray(value) ? value.filter((item): item is string => typeof item === 'string' && path.isAbsolute(item)) : [];
  writeJsonFileAtomic(file, [...new Set([root, ...roots])]);
}

export function runtimeServiceSpecs(settings: string, installed: RuntimeInstalled | null, local: LocalRuntimeBinding | null): LaunchSpec[] {
  const result = new Map<string, LaunchSpec>();
  const add = (spec: LaunchSpec) => {
    const receipt = readSpec(spec.root);
    const same = receipt && localPathKey(receipt.directory) === localPathKey(spec.directory) && localPathKey(receipt.python) === localPathKey(spec.python);
    result.set(localPathKey(spec.root), same ? { ...spec, ...receipt } : spec);
  };
  const roots = readLocalJson(path.join(settings, 'comfyui-service-roots.json'));
  for (const root of Array.isArray(roots) ? roots.slice(0, 200) : []) {
    if (typeof root !== 'string' || !path.isAbsolute(root)) continue;
    const spec = readSpec(root); if (spec) add(spec);
  }
  const localRoot = path.join(settings, 'comfyui-local');
  try {
    for (const entry of fs.readdirSync(localRoot, { withFileTypes: true })) {
      if (!entry.isDirectory() || !/^[a-f0-9]{20}$/.test(entry.name)) continue;
      const spec = readSpec(path.join(localRoot, entry.name)); if (spec) add(spec);
    }
  } catch { /* No local runtimes yet. */ }
  if (installed) add({ root: installed.root, port: installed.port, directory: path.join(installed.root, 'r', installed.release, 'comfyui-backend', 'ComfyUI'), python: path.join(installed.root, 'r', installed.release, 'python', 'python.exe') });
  if (local) add(local);
  return [...result.values()];
}
