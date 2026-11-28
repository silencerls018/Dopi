// Read-only prompt-contract replay of saved supervised runs. This is not a
// live agent run and does not manufacture native completion evidence.
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
const require = createRequire(import.meta.url);
const { build } = createRequire(require.resolve('vite/package.json'))('esbuild');
const root = fileURLToPath(new URL('../', import.meta.url));
const directory = path.join(root, '.artifacts', 'delivery-first-verification');
fs.mkdirSync(directory, { recursive: true });
const entry = `
import fs from 'node:fs';
import crypto from 'node:crypto';
import { parseFinalVideoPromptPackage } from './electron/kanban/videoPromptPackage';
import { normalizeCrewDelivery } from './electron/kanban/crewDeliveryNormalization';
const report = [];
for (const name of ['alley','overtime','good-news','awake']) {
  const file = '.artifacts/' + name + '-live-20260911/formal-evidence.json';
  const evidence = fs.readFileSync(file, 'utf8').replace(/^\\uFEFF/, '');
  const rows = JSON.parse(evidence);
  const finals = rows.filter(row => { try { return JSON.parse(row.task.result).schema === 'final-video-prompts/v2'; } catch { return false; } });
  let raw = finals.at(-1)?.task.result;
  let source = 'saved native completed result';
  if (name === 'awake') {
    raw = JSON.stringify(JSON.parse(fs.readFileSync('.artifacts/awake-live-20260911/final-submission-1789081927.json','utf8')).result);
    source = 'saved rejected proposal; native final remained triage';
  }
  if (!raw) throw new Error('No saved prompt for ' + name);
  const normalized = normalizeCrewDelivery(JSON.parse(raw));
  const before = [], after = [];
  const legacy = parseFinalVideoPromptPackage(JSON.stringify(normalized), before, name);
  const current = parseFinalVideoPromptPackage(JSON.stringify({...normalized, delivery_policy:'delivery-first/v1'}), after, name);
  report.push({name, source, scope:'prompt payload only; historical tasks are not upgraded; actor planning tested separately',
    sourceSha256:crypto.createHash('sha256').update(raw).digest('hex'), legacyAccepted:!!legacy,
    deliveryFirstAccepted:!!current, legacyIssues:[...new Set(before.map(x=>x.code))],
    currentErrors:after.filter(x=>x.severity!=='warning').map(x=>({code:x.code,path:x.path})),
    warningCodes:[...new Set(after.filter(x=>x.severity==='warning').map(x=>x.code))],
    units:current && {'15s':current.variants['15s'].map(x=>x.duration_seconds),'30s':current.variants['30s'].map(x=>x.duration_seconds)},
    evidenceUnchanged:fs.readFileSync(file,'utf8').replace(/^\\uFEFF/,'')===evidence});
}
process.stdout.write(JSON.stringify(report,null,2));
`;
const runner = path.join(directory, 'replay.cjs');
await build({ stdin: { contents: entry, resolveDir: root, loader: 'ts' }, bundle: true, platform: 'node', format: 'cjs', outfile: runner });
const run = spawnSync(process.execPath, [runner], { cwd: root, encoding: 'utf8', windowsHide: true });
if (run.status !== 0) throw new Error(run.stderr);
fs.writeFileSync(path.join(directory, 'replays.json'), run.stdout);
for (const result of JSON.parse(run.stdout)) console.log(JSON.stringify(result));
