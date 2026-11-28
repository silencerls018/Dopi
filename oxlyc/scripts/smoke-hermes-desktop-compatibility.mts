// Opt-in local integration check. Uses a temporary Hermes home, makes only GET
// requests, does not start the agent gateway and consumes no model quota.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { HermesRuntimeManager } from '../electron/ai/hermes/runtimeManager';
import { verifyHermesDesktopCompatibility } from '../electron/ai/hermes/desktopCompatibility';

const home = fs.mkdtempSync(path.join(os.tmpdir(), 'oxlyc-hermes-api-smoke-'));
const python = process.env.OXLYC_HERMES_PYTHON || path.resolve('../.runtime/hermes-venv', process.platform === 'win32' ? 'Scripts/python.exe' : 'bin/python');
const env = { ...process.env, HERMES_HOME: home, HERMES_PROFILE: 'default', OXLYC_HERMES_PROFILE: 'default', OXLYC_HERMES_PYTHON: python };
for (const key of Object.keys(env)) {
  if (key === 'HERMES_PROFILE_HOME' || key.startsWith('HERMES_KANBAN_')) delete env[key];
}
const manager = new HermesRuntimeManager({
  env,
  cwd: process.cwd(),
});
try {
  await verifyHermesDesktopCompatibility((request) => manager.requestProfileDesktopApi('default', request));
  console.log('Live Hermes skills, toolsets and MCP management APIs passed the bundled renderer contract');
} finally {
  await manager.suspendForUpdate();
  if (path.dirname(home) === path.resolve(os.tmpdir()) && path.basename(home).startsWith('oxlyc-hermes-api-smoke-')) {
    fs.rmSync(home, { recursive: true, force: true });
  }
}
