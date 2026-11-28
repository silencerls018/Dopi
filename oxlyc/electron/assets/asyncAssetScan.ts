import fs from 'node:fs/promises';
import type { Stats } from 'node:fs';
import path from 'node:path';
import { isJsonRecord, type JsonRecord } from '../jsonUtils';

/** Sequential async IO deliberately bounds disk concurrency and lets the main
 * event loop service input/IPC between files. Never follow directory symlinks. */
export async function* scanAssetFiles(roots: readonly string[]): AsyncGenerator<{
  absolutePath: string;
  stat: Stats;
  meta: JsonRecord;
}> {
  async function* walk(dir: string): AsyncGenerator<string> {
    let entries;
    try { entries = await fs.readdir(dir, { withFileTypes: true }); }
    catch (error) {
      if ((error as NodeJS.ErrnoException).code === 'ENOENT') return;
      throw error;
    }
    for (const entry of entries) {
      const file = path.join(dir, entry.name);
      if (entry.isDirectory()) yield* walk(file);
      else if (entry.isFile() && !file.endsWith('.meta') && entry.name !== '.oxlyc-scene.json') yield file;
    }
  }
  for (const root of roots) {
    for await (const absolutePath of walk(root)) {
      let stat;
      try { stat = await fs.stat(absolutePath); } catch { continue; }
      let meta: JsonRecord = {};
      try {
        const value: unknown = JSON.parse(await fs.readFile(`${absolutePath}.meta`, 'utf8'));
        if (isJsonRecord(value)) meta = value;
      } catch { /* Match legacy missing/invalid sidecar behavior. */ }
      yield { absolutePath, stat, meta };
    }
  }
}
