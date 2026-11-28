import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';
import path from 'node:path';
const require = createRequire(import.meta.url);
// Vite owns esbuild in pnpm's isolated dependency graph.
const { build } = createRequire(require.resolve('vite/package.json'))('esbuild');
const root = fileURLToPath(new URL('../', import.meta.url));
await build({
  entryPoints: [path.join(root, 'electron/kanban/crewSubmissionCli.ts')],
  outfile: path.join(root, 'resources/hermes-plugins/oxlyc-project-board/crew-gate.cjs'),
  bundle: true, platform: 'node', format: 'cjs', target: 'node20',
  plugins: [{ name: 'standalone-electron', setup(build) {
    build.onResolve({ filter: /^electron$/ }, () => ({ path: 'electron', namespace: 'standalone' }));
    build.onLoad({ filter: /.*/, namespace: 'standalone' }, () => ({ contents: 'export const app = {}; export const ipcMain = {};', loader: 'js' }));
  } }],
});
