import fs from 'node:fs';
import path from 'node:path';
import { writeJsonFileAtomic } from '../jsonFile';
import type { LaunchSpec } from './runtimeLauncher';
import { inspectLocalRuntime } from './localRuntimePaths';

export type WorkflowLibrarySource = { directory: string; label: string; personal?: boolean };
export type LibraryFile = { path: string; size: number; modified: number; created: number; read: () => Promise<Buffer> };
const MAX_BYTES = 16 * 1024 * 1024;
const cleanName = (name: string) => name.replace(/[\\/:*?"<>|]/g, '_');
const safeRelative = (name: string) => Boolean(name) && !name.includes('\0') && !name.includes('\\') && !name.startsWith('/') && !/^[a-z]:/i.test(name) && !name.split('/').some(part => !part || part === '.' || part === '..');

/** Only call with a locally recorded launch that matches the connected service. Never trust remote argv as filesystem paths. */
export function runtimeWorkflowSources(spec: LaunchSpec): WorkflowLibrarySource[] {
  const candidate = inspectLocalRuntime(spec.sourceDirectory || spec.directory, spec.sourcePython || spec.python, []);
  const sources: WorkflowLibrarySource[] = [];
  const seen = new Set<string>();
  const installationRoot = candidate.installationRoot || candidate.directory;
  const volume = path.parse(installationRoot).root, drive = volume.replace(/[:\\/]/g, '');
  const label = `${drive ? drive + '盘 · ' : ''}${path.relative(volume, installationRoot).split(path.sep).join(' › ')}`;
  const add = (directory: string, category: string) => {
    try {
      if (!fs.statSync(directory).isDirectory()) return;
      const real = fs.realpathSync(directory), id = process.platform === 'win32' ? real.toLowerCase() : real;
      if (seen.has(id)) return;
      seen.add(id); sources.push({ directory: real, label: label + '/' + category });
    } catch { /* Missing optional workflow libraries do not prevent using the backend. */ }
  };
  add(path.join(candidate.directory, 'user', 'default', 'workflows'), '已保存');
  add(path.join(candidate.directory, 'workflows'), '安装包工作流');
  if (candidate.layout === 'SimpAI 整合包') add(path.join(path.dirname(candidate.directory), 'workflows'), '整合包预设');
  if (candidate.layout === 'MiniMax 后端') {
    for (const [relative, category] of [['userdata/user/default/workflows', 'MiniMax 已保存'], ['userdata/default/workflows', 'MiniMax 旧版已保存'], ['userdata/workflows', 'MiniMax 工作流']])
      add(path.join(installationRoot, relative), category);
  }
  add(path.join(spec.root, 'data', 'user', 'default', 'workflows'), '服务保存');
  return sources;
}

/** Read-through library; all editor mutations are handled in the project's userdata directory. */
export class WorkflowLibrary {
  private readonly hiddenFile: string;
  private hidden: Set<string>;
  private cached?: { time: number; files: Map<string, LibraryFile> };
  constructor(projectDirectory: string, private readonly sources: WorkflowLibrarySource[], private readonly service?: string) {
    this.hiddenFile = path.join(projectDirectory, 'library-hidden.json');
    try { const data: unknown = JSON.parse(fs.readFileSync(this.hiddenFile, 'utf8')); this.hidden = new Set(Array.isArray(data) ? data.filter(item => typeof item === 'string') : []); }
    catch { this.hidden = new Set(); }
  }
  hide(name: string) { this.hidden.add(name); writeJsonFileAtomic(this.hiddenFile, [...this.hidden]); }
  async files(refresh = false): Promise<Map<string, LibraryFile>> {
    if (!refresh && this.cached && Date.now() - this.cached.time < 1000) return new Map([...this.cached.files].filter(([name]) => !this.hidden.has(name)));
    const files = new Map<string, LibraryFile>();
    let remaining = 20_000;
    for (const source of this.sources) {
      try { if (fs.realpathSync(source.directory) !== source.directory) continue; } catch { continue; }
      const prefix = source.personal ? 'workflows/我的工作流' : 'workflows/环境工作流/' + source.label.split('/').map(cleanName).join('/');
      const walk = (directory: string, depth: number) => {
        if (depth > 12 || remaining <= 0) return;
        let entries: fs.Dirent[];
        try { entries = fs.readdirSync(directory, { withFileTypes: true }); } catch { return; }
        for (const entry of entries) {
          if (--remaining < 0) return;
          if (entry.isSymbolicLink()) continue;
          const file = path.join(directory, entry.name);
          if (entry.isDirectory()) { walk(file, depth + 1); continue; }
          if (!entry.isFile() || !/\.json$/i.test(entry.name)) continue;
          try {
            const stat = fs.statSync(file);
            if (stat.size > MAX_BYTES) continue;
            const name = prefix + '/' + path.relative(source.directory, file).replace(/\\/g, '/');
            files.set(name, { path: name, size: stat.size, modified: stat.mtimeMs, created: stat.birthtimeMs, read: async () => {
              // Recheck every component in case a source folder was replaced by a junction after listing.
              let current = file;
              while (current !== source.directory) {
                if (fs.lstatSync(current).isSymbolicLink()) throw new Error('工作流源路径已变化，请重新打开编辑器');
                current = path.dirname(current);
              }
              if (fs.realpathSync(source.directory) !== source.directory || fs.statSync(file).size > MAX_BYTES) throw new Error('工作流源路径或大小已变化');
              return fs.promises.readFile(file);
            } });
          } catch { /* Removed or inaccessible source files are not exposed. */ }
        }
      };
      walk(source.directory, 0);
    }
    // A connected external/remote service can expose its own library through its official read API.
    // No local path reported by that service is ever opened on this computer.
    if (this.service && !this.sources.some(source => !source.personal)) {
      const prefix = 'workflows/环境工作流/' + cleanName(new URL(this.service).host) + '/服务工作流';
      const response = await fetch(this.service + '/userdata?dir=workflows&recurse=true&full_info=true', { signal: AbortSignal.timeout(5000), redirect: 'error' }).catch(() => null);
      if (response?.ok) {
        const rows: unknown = await response.json();
        if (!Array.isArray(rows)) throw new Error('服务返回的工作流列表格式不兼容');
        for (const item of rows.slice(0, 20_000)) {
          const relative = typeof item === 'string' ? item : item?.path;
          if (typeof relative !== 'string' || !safeRelative(relative) || !/\.json$/i.test(relative) || item?.size > MAX_BYTES) continue;
          const name = prefix + '/' + relative;
          files.set(name, { path: name, size: Number(item?.size) || 0, modified: Number(item?.modified) || 0, created: Number(item?.created) || 0, read: async () => {
            const r = await fetch(this.service + '/userdata/' + encodeURIComponent('workflows/' + relative), { signal: AbortSignal.timeout(5000), redirect: 'error' });
            if (!r.ok) throw new Error('无法读取所连接服务的工作流');
            const data = Buffer.from(await r.arrayBuffer()); if (data.length > MAX_BYTES) throw new Error('工作流超过 16 MB'); return data;
          } });
        }
      }
    }
    this.cached = { time: Date.now(), files };
    return new Map([...files].filter(([name]) => !this.hidden.has(name)));
  }
}
