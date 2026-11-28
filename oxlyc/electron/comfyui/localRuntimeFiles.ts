import fs from 'node:fs';
import path from 'node:path';

export function isFile(value: string): boolean { try { return fs.statSync(value).isFile(); } catch { return false; } }
export function isDirectory(value: string): boolean { try { return fs.statSync(value).isDirectory(); } catch { return false; } }
export function readLocalJson(file: string): Record<string, unknown> | unknown[] | null {
  try { if (fs.statSync(file).size > 2 * 1024 ** 2) return null; return JSON.parse(fs.readFileSync(file, 'utf8')); } catch { return null; }
}
export function localPathKey(value: string): string {
  const normalized = path.resolve(value); return process.platform === 'win32' ? normalized.toLowerCase() : normalized;
}
export function uniqueExistingPaths(values: string[], kind: 'file' | 'directory'): string[] {
  const paths = new Map<string, string>();
  for (const value of values) {
    if (!(kind === 'file' ? isFile(value) : isDirectory(value))) continue;
    // Preserve Python's venv path: resolving its executable symlink can activate the base environment.
    try { const resolved = kind === 'file' ? path.resolve(value) : fs.realpathSync(value); paths.set(localPathKey(resolved), resolved); } catch { /* Removed during discovery. */ }
  }
  return [...paths.values()];
}
export function cleanLocalDirectory(value: string): string {
  const cleaned = typeof value === 'string' ? value.trim().replace(/^"(.*)"$/, '$1') : '';
  if (!path.isAbsolute(cleaned) || cleaned.startsWith('\\\\')) throw new Error('请选择本机磁盘上的 ComfyUI 本地安装目录');
  return path.resolve(cleaned);
}
