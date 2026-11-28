// Bundle the pinned official Desktop client unchanged for Electron's native transport.
import { createRequire } from 'node:module';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { candidateHermesDesktopSource, selectedHermesDesktopSource } from './hermes-desktop-build.mjs';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const outputIndex = process.argv.indexOf('--out-dir');
if (outputIndex >= 0 && !process.argv[outputIndex + 1]) throw new Error('--out-dir requires a directory');
const outputRoot = outputIndex < 0 ? resolve(root, 'dist-electron') : resolve(process.argv[outputIndex + 1]);
const candidateIndex = process.argv.indexOf('--candidate-request');
const { sourceRoot, manifest } = candidateIndex < 0 ? selectedHermesDesktopSource(root)
  : candidateHermesDesktopSource(root, process.argv[candidateIndex + 1]);
const require = createRequire(resolve(sourceRoot, 'apps/desktop/package.json'));
const { build } = require('esbuild');
await build({
  entryPoints: [resolve(sourceRoot, 'apps/desktop/src/api/client.ts')],
  outfile: resolve(outputRoot, 'ai/hermes/officialGateway.cjs'),
  bundle: true, platform: 'node', format: 'cjs', target: 'node22',
  alias: { '@hermes/shared': resolve(sourceRoot, 'apps/shared/src/index.ts') },
  banner: { js: `// Official Hermes Desktop ${manifest.sha}; generated, do not edit.\nconst WebSocket = require('undici').WebSocket;` },
});
console.log(`Bundled official Hermes gateway client ${manifest.sha.slice(0, 12)}`);
