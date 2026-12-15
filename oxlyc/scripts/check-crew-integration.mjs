// Exercise the installed Hermes native project/crew hooks without a model.
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const [python, source] = process.argv.slice(2);
if (!python || !source) throw new Error('Usage: node check-crew-integration.mjs <managed Python> <active Hermes source>');
const script = fileURLToPath(new URL('../resources/hermes-plugins/oxlyc-project-scope/check_hermes_compat.py', import.meta.url));
const run = spawnSync(python, ['-B', '-X', 'utf8', script, source], { stdio: 'inherit', windowsHide: true });
if (run.error) throw run.error;
process.exitCode = run.status ?? 1;
