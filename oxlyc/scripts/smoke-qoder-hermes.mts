// Opt-in live test: consumes model quota; all Kanban writes go to a fresh test home.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { startQoderAgentServer } from '../electron/ai/qoderAgent/chatServer';

const started = await startQoderAgentServer({ port: 0, requestTimeoutMs: 90000 });
if (!started.ok) throw new Error(started.error);
const handle = started.handle;
const home = fs.mkdtempSync(path.join(os.tmpdir(), 'oxlyc-qoder-hermes-smoke-'));
console.log('Isolated Hermes home:', home);
try {
  const python = process.env.OXLYC_HERMES_PYTHON || path.resolve('../.runtime/hermes-venv/Scripts/python.exe');
  const exit = await new Promise<number | null>((resolve, reject) => {
    const env = { ...process.env, HERMES_HOME: home, HERMES_PROFILE: 'default',
      QODER_BRIDGE_URL: handle.baseUrl, QODER_BRIDGE_TOKEN: handle.token };
    for (const key of Object.keys(env)) {
      if (key.startsWith('HERMES_KANBAN_') || key === 'HERMES_PROFILE_HOME') delete env[key];
    }
    const child = spawn(python, ['-X', 'utf8', 'scripts/smoke-qoder-hermes.py'], { env, windowsHide: true, stdio: 'inherit' });
    child.on('error', reject);
    child.on('exit', resolve);
  });
  if (exit !== 0) throw new Error(`Hermes smoke test failed (${exit})`);
} finally { await handle.close(); }
