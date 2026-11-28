// Real pinned Hermes gateway and the production LibTV proxy; local fixtures only.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import http from 'node:http';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';
import { selectedRuntime } from '../../scripts/hermes-runtime-setup.mjs';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const output = fs.mkdtempSync(path.join(os.tmpdir(), 'oxlyc-libtv-startup-'));
process.env.OXLYC_SETTINGS_DIR = path.join(output, 'settings');
process.env.OXLYC_CAPABILITY_DIR = path.join(output, 'capability');
process.env.HERMES_HOME = path.join(output, 'unused-root');
const require = createRequire(import.meta.url);
const get = file => require(path.join(root, 'dist-electron', file));
const { handleLibtvMcpRequest } = get('catalog/libtvMcpProxy.js');
const { setLibtvMcpEnabled, saveLibtvMcpCredentials, libtvMcpConfigured } = get('catalog/libtvMcpStore.js');
const { withLibtvMcpRegistration } = get('catalog/libtvMcpProfiles.js');
const { ensureToken } = get('capabilityCore/security.js');
const { HermesRuntimeManager } = get('ai/hermes/runtimeManager.js');
const runtime = selectedRuntime(path.dirname(root));
setLibtvMcpEnabled(true);
saveLibtvMcpCredentials({ redirectUrl: 'http://127.0.0.1/fixture-callback', client: { client_id: 'local-fixture' } });
assert.equal(libtvMcpConfigured(), false);
const token = ensureToken();
const requests = [];
const server = http.createServer((req, res) => {
  if (req.url !== '/libtv-mcp') { res.writeHead(404); res.end('{}'); return; }
  requests.push({ method: req.method, at: Date.now() });
  void handleLibtvMcpRequest(req, res);
});
await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
const url = `http://127.0.0.1:${server.address().port}/libtv-mcp`;
const profiles = ['default', 'oxlyc', 'film-director', 'gaffer', 'cinematographer', 'production-designer', 'screenwriter', 'fixture-bot'];
const manager = new HermesRuntimeManager({ cwd: root, env: { ...process.env,
  OXLYC_HERMES_PYTHON: runtime.python, OXLYC_HERMES_SOURCE_DIR: runtime.sourceRoot,
  OXLYC_HERMES_PROFILE: 'oxlyc', API_SERVER_KEY: undefined, HERMES_PROFILE: undefined,
  PYTHONPATH: runtime.sourceRoot, HERMES_DISABLE_LAZY_INSTALLS: '1', NO_PROXY: 'localhost,127.0.0.1,::1' } });
const result = [];
try {
  for (const stale of process.env.OXLYC_LIBTV_COMPARE_STALE === '1' ? [true, false] : [false]) {
    const home = path.join(output, stale ? 'stale-registration' : 'refreshed-registration');
    for (const profile of profiles) {
      const dir = profile === 'default' ? home : path.join(home, 'profiles', profile);
      fs.mkdirSync(dir, { recursive: true });
      const base = `_config_version: 12\nmodel:\n  default: fixture\n  provider: custom\n  base_url: http://127.0.0.1:${server.address().port}/v1\n  api_key: local-fixture\nonboarding:\n  run: false\nsessions:\n  auto_prune: false\nmemory:\n  memory_enabled: false\n  user_profile_enabled: false\nmcp_servers: {}\n`;
      const previous = withLibtvMcpRegistration(base, url, token, true, profile);
      fs.writeFileSync(path.join(dir, 'config.yaml'), stale ? previous : withLibtvMcpRegistration(previous, url, token, libtvMcpConfigured(), profile));
      fs.writeFileSync(path.join(dir, 'SOUL.md'), 'Isolated startup fixture. No model requests.\n');
      fs.writeFileSync(path.join(dir, '.env'), `API_SERVER_KEY=local-startup-${profile}\n`);
    }
    requests.length = 0;
    const start = Date.now();
    await manager.requestHomeDesktopRpc(home, 'oxlyc', 'profiles.list', {});
    const elapsedMs = Date.now() - start;
    const posts = requests.filter(row => row.method === 'POST').length;
    // The pinned SDK turns HTTP errors into generic MCPError; HTTP status alone
    // does not skip retries. Compare this optionally, without patching the vendor.
    if (stale) assert(posts >= profiles.length, 'The stale registration must reproduce real connection attempts');
    else assert.equal(requests.length, 0, 'Unauthenticated LibTV must not participate in startup');
    result.push({ stale, elapsedMs, requests: requests.length, initializeAttempts: posts, profiles: profiles.length });
    console.log('PASS', result.at(-1));
    await manager.stopHomeDesktop(home);
  }
  fs.writeFileSync(path.join(output, 'result.json'), JSON.stringify({ result, modelCalls: 0 }, null, 2));
} finally {
  await manager.suspendForUpdate();
  await new Promise(resolve => server.close(resolve));
  console.log('Evidence:', output);
}
