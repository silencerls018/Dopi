import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import { parse } from 'yaml';
import { isDirectory, isFile, uniqueExistingPaths } from './localRuntimeFiles';
import type { LocalRuntimeCandidate } from './runtimeContract';

export type ModelPathGroup = { name: string; paths: Record<string, string[]>; isDefault: boolean };
const expand = (value: string) => value.replace(/^~(?=[\\/]|$)/, os.homedir()).replace(/\$\{(\w+)\}|\$(\w+)|%(\w+)%/g, (match, a, b, c) => process.env[a || b || c] || match);
const paths = (value: unknown) => typeof value === 'string' ? value.split(/\r?\n/).map(item => item.trim()).filter(Boolean) : [];
const category = (key: string) => /^[\w-]+$/.test(key) && !['__proto__', 'constructor', 'prototype', 'base_path', 'models_root', 'is_default', 'custom_nodes'].includes(key);

/** Read the selected installation's declarations; never execute its launcher or modify its config. */
export function inspectRuntimeAssets(candidate: LocalRuntimeCandidate) {
  const modelPathGroups: ModelPathGroup[] = [], modelConfigs: string[] = [], pathWarnings: string[] = [];
  const nodePaths = [path.join(candidate.directory, 'custom_nodes')];
  const installationRoot = candidate.installationRoot || candidate.directory;
  if (candidate.layout === 'ComfyUI Desktop' && installationRoot !== candidate.directory) nodePaths.push(path.join(installationRoot, 'custom_nodes'));
  if (candidate.layout === 'MiniMax 后端') nodePaths.push(path.join(installationRoot, 'userdata', 'custom_nodes'));
  let parentRelative = false, modelRootReset = false;
  try {
    const loader = path.join(candidate.directory, 'utils', 'extra_config.py');
    if (fs.statSync(loader).size < 128 * 1024) {
      const source = fs.readFileSync(loader, 'utf8');
      parentRelative = /os\.path\.join\(\s*['"]\.\.\/['"]\s*,\s*y\s*\)/.test(source);
      modelRootReset = source.includes('models_root') && source.includes('folder_paths.reset_folder_names_and_paths');
    }
  } catch { /* Standard ComfyUI resolves relative paths from the YAML directory. */ }
  const configFiles = [path.join(candidate.directory, 'extra_model_paths.yaml')];
  if (candidate.layout === 'MiniMax 后端') configFiles.push(path.join(installationRoot, 'extra_model_paths.yaml'));
  for (const file of configFiles) {
    if (!isFile(file)) continue;
    try {
      if (fs.statSync(file).size > 2 * 1024 ** 2) throw new Error('路径配置超过 2 MB');
      const config: unknown = parse(fs.readFileSync(file, 'utf8'), { maxAliasCount: 50 });
      if (!config || typeof config !== 'object' || Array.isArray(config)) throw new Error('路径配置不是分组对象');
      modelConfigs.push(file);
      for (const [name, raw] of Object.entries(config)) {
        if (!raw || typeof raw !== 'object' || Array.isArray(raw)) continue;
        const group = raw as Record<string, unknown>, base = typeof group.base_path === 'string' ? path.resolve(path.dirname(file), expand(group.base_path)) : path.dirname(file);
        const resolve = (value: string) => path.resolve(base, parentRelative && !path.isAbsolute(expand(value)) ? '..' : '.', expand(value));
        const result: ModelPathGroup = { name, paths: {}, isDefault: group.is_default === true };
        // Some bundles reset the model root before registering per-category paths.
        if (typeof group.models_root === 'string') {
          const modelRoot = path.resolve(parentRelative ? path.dirname(candidate.directory) : candidate.directory, expand(group.models_root));
          if (isDirectory(modelRoot)) for (const entry of fs.readdirSync(modelRoot, { withFileTypes: true }))
            if ((entry.isDirectory() || entry.isSymbolicLink()) && category(entry.name)) result.paths[entry.name] = [path.join(modelRoot, entry.name)];
        }
        for (const [key, value] of Object.entries(group)) {
          const resolved = paths(value).map(resolve);
          if (key === 'custom_nodes') nodePaths.push(...resolved);
          else if (category(key) && resolved.length) result.paths[key] = [...new Set([...(result.paths[key] || []), ...resolved])];
        }
        modelPathGroups.push(result);
      }
    } catch (error) { pathWarnings.push(`${file}：${(error as Error).message}`); }
  }
  const customNodePaths = uniqueExistingPaths(nodePaths, 'directory');
  let customNodeCount = 0;
  for (const folder of customNodePaths) {
    try { customNodeCount += fs.readdirSync(folder, { withFileTypes: true }).filter(entry => !entry.name.startsWith('.') && entry.name !== '__pycache__' && !entry.name.endsWith('.disabled')
      && (entry.isFile() ? entry.name.endsWith('.py') && !entry.name.endsWith('.example.py') : isFile(path.join(folder, entry.name, '__init__.py')))).length; }
    catch { pathWarnings.push('无法读取插件目录：' + folder); }
  }
  return { modelPathGroups, modelConfigs, customNodePaths, customNodeCount, pathWarnings, modelRootReset };
}
