import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import { expect, it } from 'vitest';
import { qoderReasoningEfforts } from './reasoning';

it('only exposes reasoning when the installed CLI advertises it, without starting a model request', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'oxlyc-qoder-effort-test-'));
  try {
    const script = path.join(dir, 'help.cjs');
    fs.writeFileSync(script, "if(process.argv[2]!=='--help')process.exit(1);console.log('--reasoning-effort <level>');");
    const entry = { hostExe: process.execPath, runtimeScript: script, installDir: dir };
    expect(await qoderReasoningEfforts(entry)).toEqual(['none', 'low', 'medium', 'high', 'xhigh', 'max']);
    const old = path.join(dir, 'old.cjs'); fs.writeFileSync(old, "console.log('--model <model>');");
    expect(await qoderReasoningEfforts({ ...entry, runtimeScript: old })).toEqual([]);
    expect(await qoderReasoningEfforts(null)).toEqual([]);
  } finally {
    if (path.dirname(path.resolve(dir)) === path.resolve(os.tmpdir()) && path.basename(dir).startsWith('oxlyc-qoder-effort-test-')) {
      fs.rmSync(dir, { recursive: true, force: true });
    }
  }
});
