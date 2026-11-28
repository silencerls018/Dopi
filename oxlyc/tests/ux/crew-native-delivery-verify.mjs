// Read-only desktop acceptance continuation for an already delivered live run.
// No role payloads or model responses are created here.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';
import { _electron as electron } from 'playwright';

export function assertCrewCanvasPreserved(before, after) {
  const normalized = structuredClone(after);
  for (const node of normalized.nodes || []) {
    const prior = before.nodes?.find(row => row.id === node.id);
    // The renderer seeds presentation defaults for new imported shot nodes.
    // Only absent defaults may be added; existing values and all creative,
    // model, result, layout and history fields must remain identical.
    for (const key of ['categoryId', 'renderKind', 'shotIndex']) {
      if (prior && !(key in prior)) delete node[key];
    }
  }
  assert.deepEqual(normalized, before, 'Reload changed persisted canvas content');
}

async function verify(output) {
  const root = process.cwd(), require = createRequire(import.meta.url);
  const run = JSON.parse(fs.readFileSync(path.join(output, 'run.json'), 'utf8'));
  const delivery = JSON.parse(fs.readFileSync(path.join(output, 'delivery.json'), 'utf8'));
  const deployment = JSON.parse(fs.readFileSync(path.resolve(root, '../.runtime/hermes-deployment.json'), 'utf8'));
  const env = { ...process.env, OXLYC_E2E: '1', OXLYC_E2E_ALLOW_MULTI_INSTANCE: '1',
    OXLYC_ELECTRON_USER_DATA_DIR: path.join(output, 'user-data'), OXLYC_SETTINGS_DIR: path.join(output, 'settings'),
    OXLYC_PROJECTS_DIR: path.join(output, 'projects'), HERMES_HOME: path.join(output, 'hermes'),
    HERMES_GATEWAY_LOCK_DIR: path.join(output, 'gateway-locks'), OXLYC_HERMES_PROFILE: 'oxlyc',
    OXLYC_DESKTOP_REMOTE_DEBUGGING_PORT: '0',
    OXLYC_HERMES_SOURCE_DIR: path.resolve(root, '../.runtime/hermes-agent-sources', deployment.sha),
    OXLYC_HERMES_PYTHON: path.resolve(root, '../.runtime', deployment.venvDirectory, 'Scripts/python.exe') };
  for (const name of ['ELECTRON_RUN_AS_NODE', 'VITE_DEV_SERVER_URL', 'OXLYC_DESKTOP_DEV', 'HERMES_PROFILE', 'OXLYC_DISABLE_CAPABILITY_CORE']) delete env[name];
  const app = await electron.launch({ executablePath: require('electron'), args: [path.join(output, 'main.cjs')], cwd: root, env, timeout: 90_000 });
  try {
    const page = await app.firstWindow(); await page.waitForLoadState('domcontentloaded');
    await page.waitForFunction(() => !!window.oxlycDesktop?.projects);
    await page.evaluate(id => { location.hash = '/studio?projectId=' + id; }, run.projectId);
    await page.getByRole('button', { name: '画布', exact: true }).click();
    await page.locator('.generation-canvas-v2__stage').waitFor({ timeout: 30_000 });
    await page.locator('.canvas-loading-boundary[aria-busy="false"]').waitFor({ timeout: 30_000 });
    const read = () => page.evaluate(id => window.oxlycDesktop.projects.read(id), run.projectId);
    const first = await read();
    const videos = first.payload.generationCanvas.nodes.filter(node => node.kind === 'video');
    assertCrewCanvasPreserved({ nodes: delivery.videos }, { nodes: videos });
    assert.equal(delivery.state.status, 'delivered');
    for (let i = 0; i < 2; i++) {
      await page.reload();
      await page.locator('.generation-canvas-v2__stage').waitFor({ timeout: 30_000 });
      await page.locator('.canvas-loading-boundary[aria-busy="false"]').waitFor({ timeout: 30_000 });
      assertCrewCanvasPreserved(first.payload.generationCanvas, (await read()).payload.generationCanvas);
    }
    const dir = path.join(run.projectRoot, '.oxlyc/crew-deliveries');
    const states = fs.readdirSync(dir).map(name => path.join(dir, name, 'state.json')).filter(file => fs.existsSync(file));
    assert.equal(states.length, 1);
    assert.deepEqual(JSON.parse(fs.readFileSync(states[0], 'utf8')), delivery.state, 'Reopening changed completed delivery');
    const text = videos.map(node => node.prompt).join('\n');
    for (const line of ['把门关上。', '现在说吧。']) assert.equal(text.split(line).length - 1, 1);
    assert(videos.every(node => node.status === 'idle' && !node.result));
    await page.screenshot({ path: path.join(output, 'canvas-delivered.png'), timeout: 15_000 });
    const result = { passed: true, projectId: run.projectId, output,
      roles: Object.keys(delivery.state.sources), shots: delivery.state.sources.cinematography.payload.shots.length,
      units: delivery.state.units.map(unit => ({ id: unit.id, duration: unit.duration })), videoNodes: videos.length,
      nativeCollaboration: 'Real model run recorded in native-audit.json',
      verification: 'Restarted final build, compared with actual live delivery, then reloaded twice',
      reloadPreservedCanvas: true, noMediaGenerated: true,
      dialogueOccurrences: { '把门关上。': 1, '现在说吧。': 1 } };
    fs.writeFileSync(path.join(output, 'result.json'), JSON.stringify(result, null, 2));
    console.log('PASS real delivery retained across final-build restart and two page reloads', JSON.stringify(result));
  } finally { await app.close(); }
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  await verify(path.resolve(process.argv[2]));
}
