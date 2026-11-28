import { lstatSync, mkdirSync, readFileSync, renameSync, unlinkSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { randomUUID } from 'node:crypto';
import type { PortableRuntimeSource } from '../../../shared/portableRuntime';
import { parsePortableRuntimeSource } from './config';

const filename = 'hermes-runtime-source.json';

/** Source preference contains only an enum, never download URLs or credentials. */
export function readPortableRuntimeSource(directory: string): PortableRuntimeSource {
  try {
    const file = path.join(directory, filename), stat = lstatSync(file);
    if (!stat.isFile() || stat.isSymbolicLink() || stat.size > 1024) return 'github';
    const value = JSON.parse(readFileSync(file, 'utf8'));
    if (value?.schema !== 1) return 'github';
    return parsePortableRuntimeSource(value.source);
  } catch { return 'github'; }
}

/** Synchronous atomic preference update keeps the source-change idle check and
 * transport reconfiguration in one main-process turn. No runtime files change. */
export function writePortableRuntimeSource(directory: string, source: PortableRuntimeSource): void {
  parsePortableRuntimeSource(source);
  mkdirSync(directory, { recursive: true });
  const temporary = path.join(directory, `${filename}.${randomUUID()}.tmp`);
  try {
    writeFileSync(temporary, JSON.stringify({ schema: 1, source }) + '\n', { flag: 'wx', mode: 0o600 });
    renameSync(temporary, path.join(directory, filename));
  } finally {
    try { unlinkSync(temporary); } catch (error) { if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw error; }
  }
}
