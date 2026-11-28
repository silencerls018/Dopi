// Real Electron IPC, the bundled BOT iframe, and the installed Hermes runtime.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';
import { _electron } from 'playwright';

const require = createRequire(import.meta.url);
const root = fileURLToPath(new URL('../../', import.meta.url));
const temp = fs.mkdtempSync(path.join(os.tmpdir(), 'dopi-bot-sync-'));
const entry = path.join(temp, 'entry.cjs');
fs.writeFileSync(entry, [
  "const {app, BrowserWindow} = require('electron');",
  `app.setAppPath(${JSON.stringify(root)});`,
  'BrowserWindow.prototype.show = function () {};',
  `require(${JSON.stringify(path.join(root, 'dist-electron/main.js'))});`,
].join('\n'));
const env = { ...process.env, OXLYC_E2E: '1', OXLYC_E2E_ALLOW_MULTI_INSTANCE: '1',
  OXLYC_ELECTRON_USER_DATA_DIR: path.join(temp, 'user-data'), OXLYC_SETTINGS_DIR: path.join(temp, 'settings'),
  OXLYC_PROJECTS_DIR: path.join(temp, 'projects'), OXLYC_CAPABILITY_DIR: path.join(temp, 'capability'),
  HERMES_HOME: path.join(temp, 'home'), HERMES_GATEWAY_LOCK_DIR: path.join(temp, 'locks'),
  OXLYC_HERMES_PROFILE: 'oxlyc', OXLYC_DISABLE_CAPABILITY_CORE: '1' };
delete env.ELECTRON_RUN_AS_NODE;
delete env.VITE_DEV_SERVER_URL;
delete env.OXLYC_DESKTOP_DEV;

const app = await _electron.launch({ executablePath: require('electron'), args: [entry], cwd: root, env, timeout: 90000 });
try {
  const page = await app.firstWindow();
  await page.waitForFunction(() => window.oxlycDesktop?.projects);
  const project = await page.evaluate(() => window.oxlycDesktop.projects.create({ name: 'BOT sync test' }));
  const rpc = (method, params) => page.evaluate(async ({ projectId, method, params }) => {
    const result = await window.oxlycDesktop.bots.desktop(projectId, { kind: 'rpc', profile: 'oxlyc', method, params });
    if (result?.__oxlycRpcError) throw new Error(result.__oxlycRpcError.message);
    return result;
  }, { projectId: project.id, method, params });

  const [roster, sync] = await Promise.all([
    rpc('profiles.list', {}), rpc('profiles.list', { include_sessions: false }),
  ]);
  assert(roster.profiles.some(profile => profile.name === 'film-director'), 'fresh project has director');
  const owner = sync.profiles.find(profile => profile.name === 'default');
  assert(owner, 'group authority exists');
  const room = { roomId: 'roster-sync-room', name: 'Sync Test Crew', revision: 1, log: [],
    members: [{ name: 'film-director', title: 'Director' }, { name: 'gaffer', title: 'Gaffer' }] };
  const metaKey = 'hermes-bots-groups';
  const configured = await rpc('profiles.configure', { name: 'default',
    ui_meta_expected_revisions: { [metaKey]: owner.ui_meta_revisions?.[metaKey] || 0 },
    ui_meta: { [metaKey]: { version: 3, rooms: { [room.roomId]: room }, deleted: {}, updatedAt: Date.now() } } });
  assert.equal(configured.applied.ui_meta, true);
  const readback = await rpc('profiles.list', { include_sessions: false });
  const saved = readback.profiles.find(profile => profile.name === 'default').ui_meta[metaKey].rooms[room.roomId];
  assert.deepEqual(saved.members.map(member => member.name), ['film-director', 'gaffer']);

  const url = new URL(page.url());
  url.searchParams.set('step', 'create');
  url.hash = '/studio?projectId=' + encodeURIComponent(project.id);
  await page.goto(url.href);
  const button = page.getByRole('button', { name: 'BOT 模式', exact: true });
  await button.waitFor({ timeout: 45000 });
  const selector = 'iframe[title="Hermes 官方 Bots 与群聊"]';
  if (!await page.locator(selector).isVisible()) await button.click();
  const frame = page.frameLocator(selector);
  await frame.getByText(room.name, { exact: true }).first().waitFor({ timeout: 90000 });
  await frame.locator('[data-roster-key="local::film-director"]').first().waitFor({ timeout: 30000 });
  assert.doesNotMatch(await frame.locator('body').innerText(), /Roster refresh failed|群聊同步失败/);
  console.log('PASS fresh project roster, real group metadata write/read, and BOT iframe hydration');
} finally {
  await app.close();
  fs.rmSync(temp, { recursive: true, force: true, maxRetries: 10, retryDelay: 250 });
}
