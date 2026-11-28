// Exercise the real installed Hermes hook against a disposable complete crew.
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
const require = createRequire(import.meta.url);
const { build } = createRequire(require.resolve('vite/package.json'))('esbuild');
const root = fileURLToPath(new URL('../', import.meta.url));
const [python, hermesSource] = process.argv.slice(2);
if (!python || !hermesSource) throw new Error('Usage: node check-crew-integration.mjs <managed Python> <active Hermes source>');
const temp = fs.mkdtempSync(path.join(os.tmpdir(), 'oxlyc-crew-integration-'));
try {
  const runner = path.join(temp, 'fixture.cjs'), fixture = path.join(temp, 'fixture.json');
  await build({ stdin: { contents: 'import {graph} from "./electron/kanban/crewContractTestFixtures"; process.stdout.write(JSON.stringify(graph()));', resolveDir: root, loader: 'ts' }, bundle: true, platform: 'node', format: 'cjs', outfile: runner });
  const data = spawnSync(process.execPath, [runner], { encoding: 'utf8', windowsHide: true });
  if (data.status !== 0) throw new Error(data.stderr);
  fs.writeFileSync(fixture, data.stdout);
  const tested = spawnSync(python, [path.join(root, 'resources/hermes-plugins/oxlyc-project-board/check_hermes_compat.py'), hermesSource, process.execPath, fixture], { stdio: 'inherit', windowsHide: true, env: { ...process.env, PYTHONUTF8: '1' } });
  process.exitCode = tested.status || 0;
} finally { fs.rmSync(temp, { recursive: true, force: true }); }
