import path from 'node:path';
import os from 'node:os';
import fs from 'node:fs';
import { cleanLocalDirectory, isFile, localPathKey, readLocalJson } from './localRuntimeFiles';
import { writeJsonFileAtomic } from '../jsonFile';
import type { LocalRuntimeCandidate } from './runtimeContract';

export type RuntimeHint = { directory: string; python?: string; models?: string[]; source?: string; core?: string; remembered?: boolean; label?: string };
const absolute = (value: unknown): value is string => typeof value === 'string' && path.isAbsolute(value) && !value.startsWith('\\\\');
const object = (value: unknown): Record<string, unknown> => value && typeof value === 'object' && !Array.isArray(value) ? value as Record<string, unknown> : {};
type Selections = { version: 1; selected: string; installations: RuntimeHint[] };
export function readRuntimeSelections(settings: string): Selections {
  const file = path.join(settings, 'comfyui-added-installations.json');
  if (!fs.existsSync(file)) return { version: 1, selected: '', installations: [] };
  const value = object(readLocalJson(file));
  if (value.version !== 1 || !Array.isArray(value.installations)) throw new Error('已添加环境的记录无法读取，原文件已保留');
  return { version: 1, selected: absolute(value.selected) ? value.selected : '', installations: value.installations.filter(item => absolute(object(item).directory)) as RuntimeHint[] };
}
export function rememberRuntimeSelection(settings: string, selected: string, candidate: LocalRuntimeCandidate): void {
  const saved = readRuntimeSelections(settings), directory = cleanLocalDirectory(selected);
  const rest = saved.installations.filter(item => localPathKey(item.core || item.directory) !== localPathKey(candidate.directory));
  if (rest.length >= 500) throw new Error('已添加环境数量过多，请检查环境记录');
  const entry: RuntimeHint = { directory, core: candidate.directory, python: candidate.python || undefined, label: candidate.layout, source: '已添加', remembered: true };
  writeJsonFileAtomic(path.join(settings, 'comfyui-added-installations.json'), { version: 1, selected: directory, installations: [entry, ...rest] });
}

// Read only documented installation fields, never credentials or launcher/account state.
export function readRuntimeHints(settings?: string, home = os.homedir()): RuntimeHint[] {
  const hints: RuntimeHint[] = [{ directory: path.join(home, '.hub', 'plugin-data', 'comfyui'), source: 'MiniMax' }];
  if (settings) {
    hints.push(...readRuntimeSelections(settings).installations.map(item => ({ ...item, source: '已添加', remembered: true })));
    const saved = object(readLocalJson(path.join(settings, 'comfyui-local.json')));
    const history = readLocalJson(path.join(settings, 'comfyui-local-installations.json'));
    for (const entry of [saved, ...(Array.isArray(history) ? history.slice(0, 100) : [])]) {
      const item = object(entry);
      if (absolute(item.directory)) hints.push({ directory: item.directory, python: absolute(item.python) ? item.python : undefined, source: '已使用' });
    }
    const owned = object(readLocalJson(path.join(settings, 'comfyui-runtime.json')));
    if (absolute(owned.root)) hints.push({ directory: owned.root, source: 'Dopi' });
    const simpai = object(readLocalJson(path.join(settings, 'simpai-connection.json')));
    if (absolute(simpai.installDir)) hints.push({ directory: simpai.installDir, source: 'SimpAI' });
  }
  const roaming = home === os.homedir() && process.env.APPDATA || path.join(home, 'AppData', 'Roaming');
  const local = home === os.homedir() && process.env.LOCALAPPDATA || path.join(home, 'AppData', 'Local');
  for (const app of ['ComfyUI', 'Comfy Desktop', 'Comfy-Desktop', 'comfyui-desktop-2']) {
    const configDir = path.join(roaming, app);
    const config = object(readLocalJson(path.join(configDir, 'config.json')));
    if (absolute(config.basePath)) {
      const core = path.join(local, 'Programs', 'ComfyUI', 'resources', 'ComfyUI');
      hints.push({ directory: config.basePath, core: isFile(path.join(core, 'main.py')) ? core : undefined,
        python: path.join(config.basePath, '.venv', 'Scripts', 'python.exe'), models: [path.join(config.basePath, 'models')], source: 'ComfyUI Desktop' });
    }
    const list = readLocalJson(path.join(configDir, 'installations.json'));
    for (const entry of Array.isArray(list) ? list.slice(0, 100) : []) {
      const item = object(entry);
      if (!absolute(item.installPath)) continue;
      hints.push({ directory: item.installPath, python: absolute(item.adoptedPythonPath) ? item.adoptedPythonPath : undefined,
        models: Array.isArray(item.modelDirs) ? item.modelDirs.filter(absolute) : [], source: 'ComfyUI Desktop' });
    }
    const prefs = object(readLocalJson(path.join(configDir, 'settings.json')));
    if (absolute(prefs.installDir)) hints.push({ directory: prefs.installDir, source: 'ComfyUI Desktop' });
  }
  return hints;
}
