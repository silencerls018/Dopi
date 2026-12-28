const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { spawnSync } = require('node:child_process');
const { createRequire } = require('node:module');
const builder = createRequire(require.resolve('electron-builder'));
const asar = createRequire(builder.resolve('app-builder-lib'))('@electron/asar');

// Keep SDKs, never SDK postinstall downloads or a developer's CLI.
const sdkFilters = [
  '!**/node_modules/{@qoder-ai/qoder-agent-sdk,qoder-sdk-legacy}/dist/{_bundled,_worker}{,/**}',
  '!**/node_modules/@tencent-ai/agent-sdk/cli{,/**}',
];
const excludedClient = /(?:^|\/)(?:(?:@qoder-ai\/qoder-agent-sdk|qoder-sdk-legacy)\/dist\/(?:_bundled|_worker)|@tencent-ai\/(?:agent-sdk\/cli|codebuddy-code)|@minimax-ai\/code|@openai\/codex(?:-(?:win32|linux|darwin)-(?:x64|arm64))?)(?:\/|$)/;

function configureAgentSdkFilters({ packager }) {
  const main = packager.config.files.find(set => !set.from && !set.to);
  if (!Array.isArray(main?.filter)) throw Error('Missing normalized release file filters');
  for (const pattern of sdkFilters) if (!main.filter.includes(pattern)) main.filter.push(pattern);
}

function verifyAgentRuntime(archive, files = asar.listPackage(archive).map(file => file.replaceAll('\\', '/').replace(/^\//, ''))) {
  const blocked = files.find(name => excludedClient.test(name));
  if (blocked) throw Error('Release contains on-demand client: ' + blocked);
  const required = [
    'node_modules/@qoder-ai/qoder-agent-sdk/dist/index.js',
    'node_modules/qoder-sdk-legacy/dist/index.js',
    'node_modules/@tencent-ai/agent-sdk/lib/index.js',
    'resources/doubao-bridge/bridge.mjs',
  ];
  for (const file of required) {
    if (!files.includes(file)) throw Error('Missing agent entry: ' + file);
    const info = asar.statFile(archive, path.normalize(file), false);
    if (!info.size || info.link || info.unpacked) throw Error('Invalid agent entry: ' + file);
  }
  // Electron can import ASAR directly. Run the build tool's Electron, never the
  // installed app, a system Node, an account probe or a model request.
  const home = fs.mkdtempSync(path.join(os.tmpdir(), 'dopi-agent-check-'));
  try {
    const child = spawnSync(require('electron'), [path.join(__dirname, 'verify-agent-imports.cjs'), path.resolve(archive)], {
      windowsHide: true, cwd: home, encoding: 'utf8', timeout: 20000,
      env: {
        ELECTRON_RUN_AS_NODE: '1', PATH: '', HOME: home, USERPROFILE: home, APPDATA: home, LOCALAPPDATA: home,
        TMPDIR: home, TEMP: home, TMP: home, SystemRoot: process.env.SystemRoot,
      },
    });
    if (child.error) throw child.error;
    if (child.status !== 0 || !child.stdout.includes('DOPI_AGENT_IMPORTS_OK')) {
      throw Error('Packaged agent import failed: ' + child.stderr.slice(0, 2000));
    }
  } finally {
    fs.rmSync(home, { recursive: true, force: true });
  }
}

module.exports = { configureAgentSdkFilters, excludedClient, verifyAgentRuntime };
