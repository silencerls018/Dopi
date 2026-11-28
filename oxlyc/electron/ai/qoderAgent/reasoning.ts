import { spawn } from 'node:child_process';
import { statSync } from 'node:fs';
import { buildQoderAgentEnv, type QoderAgentEntry } from './workerLaunch';

// Canonical values from the installed CLI and official settings schema.
// This describes the CLI; individual models can restrict or map these values.
const levels = ['none', 'low', 'medium', 'high', 'xhigh', 'max'];
const cache = new Map<string, Promise<string[]>>();
export function qoderReasoningEfforts(entry: QoderAgentEntry | null): Promise<string[]> {
  if (!entry) return Promise.resolve([]);
  let key: string;
  try { key = `${entry.hostExe}|${entry.runtimeScript || ''}|${statSync(entry.runtimeScript || entry.hostExe).mtimeMs}`; }
  catch { return Promise.resolve([]); }
  const found = cache.get(key); if (found) return found;
  const result = new Promise<string[]>(resolve => {
    const child = spawn(entry.hostExe, [...(entry.runtimeScript ? [entry.runtimeScript] : []), '--help'],
      { env: buildQoderAgentEnv(entry), windowsHide: true, stdio: ['ignore', 'pipe', 'ignore'] });
    let output = '', settled = false;
    const finish = (value: string[]) => {
      if (settled) return; settled = true; clearTimeout(timer); resolve(value);
      if (child.exitCode === null && child.signalCode === null) child.kill();
      if (!value.length) cache.delete(key);
    };
    const timer = setTimeout(() => finish([]), 8000);
    child.stdout.on('data', chunk => { output = (output + chunk).slice(-128000); });
    child.on('error', () => finish([]));
    child.on('close', code => finish(code === 0 && output.includes('--reasoning-effort') ? [...levels] : []));
  });
  cache.set(key, result); return result;
}
