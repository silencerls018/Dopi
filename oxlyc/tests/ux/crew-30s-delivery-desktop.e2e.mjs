// Actual Electron dispatcher -> renderer gateway -> canvas, with local authored
// handoffs only. All project/profile/settings data stays in the temporary root.
import { _electron as electron } from 'playwright';
import { createRequire } from 'node:module';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import assert from 'node:assert/strict';

const require = createRequire(import.meta.url), root = process.cwd();
const temp = fs.mkdtempSync(path.join(os.tmpdir(), 'oxlyc-crew-30s-'));
const output = path.join(root, '.artifacts/crew-30s-delivery');
fs.mkdirSync(output, { recursive: true });
const entry = path.join(temp, 'main.cjs');
fs.writeFileSync(entry, `const {app,BrowserWindow,ipcMain}=require('electron');
app.setAppPath(${JSON.stringify(root)});BrowserWindow.prototype.show=function(){};app.on('browser-window-created',(_event,win)=>win.hide());
globalThis.__crewRequire=require;const handle=ipcMain.handle.bind(ipcMain);ipcMain.handle=(channel,listener)=>handle(channel,async(...args)=>{
if(channel==='oxlyc:dreamina:status'||channel==='oxlyc:libtv:status')return{installed:false,loggedIn:false};return listener(...args)});
require(${JSON.stringify(path.join(root, 'dist-electron/main.js'))});`);
const env = { ...process.env, OXLYC_E2E: '1', OXLYC_E2E_ALLOW_MULTI_INSTANCE: '1', OXLYC_DISABLE_CAPABILITY_CORE: '1',
  OXLYC_ELECTRON_USER_DATA_DIR: path.join(temp, 'user-data'), OXLYC_SETTINGS_DIR: path.join(temp, 'settings'), OXLYC_PROJECTS_DIR: path.join(temp, 'projects'),
  HERMES_HOME: path.join(temp, 'hermes'), OXLYC_HERMES_PROFILE: 'oxlyc', OXLYC_DESKTOP_REMOTE_DEBUGGING_PORT: '0' };
delete env.ELECTRON_RUN_AS_NODE; delete env.VITE_DEV_SERVER_URL; delete env.OXLYC_DESKTOP_DEV;
let app;
try {
  app = await electron.launch({ executablePath: require('electron'), args: [entry], cwd: root, env, timeout: 60000 });
  const page = await app.firstWindow();
  await page.waitForLoadState('domcontentloaded');
  await page.waitForFunction(() => Boolean(window.oxlycDesktop?.projects), undefined, { timeout: 30000 });
  await page.evaluate(async () => {
    await window.oxlycDesktop.projects.create({ id: 'crew-30s-test', name: '30秒组装验收', payload: { generationCanvas: { nodes: [], edges: [], groups: [], selectedNodeIds: [] } } });
    for (const key of ['oxlyc:splash:v1', 'oxlyc:journey-tour:v1']) localStorage.setItem(key, 'seen');
    location.hash = '/studio?projectId=crew-30s-test';
  });
  await page.waitForFunction(() => document.querySelector('[data-testid="generation-canvas"]') || document.querySelector('.generation-canvas'), undefined, { timeout: 30000 }).catch(() => {});
  const result = await app.evaluate(async (_electron, { root }) => {
    const { dispatch } = globalThis.__crewRequire(root + '/dist-electron/capabilityCore/dispatcher.js');
    const { createRendererGateway } = globalThis.__crewRequire(root + '/dist-electron/capabilityCore/gateway.js');
    let modelCalls = 0;
    const ctx = { makeGateway: createRendererGateway, runTask: async () => { modelCalls++; throw new Error('Must not generate'); } };
    const scope = { projectId: 'crew-30s-test', sceneId: 'room', runId: 'run1' };
    // Wait for the actual studio canvas to hydrate before the first publication.
    let initial;
    for (let i = 0; i < 30; i++) {
      initial = await createRendererGateway(scope.projectId).readDoc();
      if (initial.capabilityCanvasId) break;
      await new Promise(resolve => setTimeout(resolve, 200));
    }
    if (!initial.capabilityCanvasId) throw new Error('Canvas did not hydrate');
    const contexts = [{ id: 'room', title: '室内对话', air: '清透', activity: '窗帘静止', foreground: '桌角', ambience: '雨声', positions: '甲桌后，乙门边', axis: '桌门轴线，机位西侧', eyelines: '甲乙相向', references: [{ category: 'scene', description: '雨夜房间' }] }];
    const ids = Array.from({ length: 7 }, (_, i) => i);
    const director = { role: 'director', revision: 1, payload: { planVersion: 'p1', parentShotIds: ids.map(i => 'D' + i), contexts, shotBriefs: ids.map(i => ({ id: 'D' + i, contextId: 'room', summary: `本镜事实${i}。` })) } };
    const acting = { role: 'acting', revision: 1, payload: { planVersion: 'p1', events: ids.map(i => ({ id: 'E' + i, parentShotId: 'D' + i, text: `甲说：“第${i}句保持原文。”` })) } };
    const dp = { role: 'cinematography', revision: 1, payload: { planVersion: 'p1', actingRevision: 1,
      shots: ids.map(i => ({ id: 'S' + i, parentShotId: 'D' + i, eventIds: ['E' + i], duration: 10, lens: '50mm，焦点在眼睛', framing: '近景', foreground: '桌角', midground: '甲', background: '门', movement: '固定轻微手持', endFraming: '停在眼睛', sound: '对白和雨声', lighting: '侧光', lightingChange: '稳定' })),
      groups: [[0, 1], [2, 3], [4, 5, 6]].map((v, i) => ({ id: 'U' + i, shotIds: v.map(n => 'S' + n) })),
    } };
    for (const submission of [director, acting]) await dispatch('crew.submit', { ...scope, ...submission }, ctx);
    const delivered = await dispatch('crew.submit', { ...scope, ...dp }, ctx);
    const canvas = await createRendererGateway(scope.projectId).readDoc();
    await dispatch('crew.retry', scope, ctx);
    const retried = await createRendererGateway(scope.projectId).readDoc();
    // An overlong new run must be retained, but never become a fourth video node.
    const badScope = { ...scope, runId: 'overlong' };
    const badDirector = structuredClone(director); badDirector.payload.parentShotIds = ['D0']; badDirector.payload.shotBriefs = [director.payload.shotBriefs[0]];
    const badActing = structuredClone(acting); badActing.payload.events = [acting.payload.events[0]];
    const badDp = structuredClone(dp); badDp.payload.shots = [{ ...dp.payload.shots[0], duration: 40 }]; badDp.payload.groups = [{ id: 'long', shotIds: ['S0'] }];
    for (const submission of [badDirector, badActing]) await dispatch('crew.submit', { ...badScope, ...submission }, ctx);
    const rejected = await dispatch('crew.submit', { ...badScope, ...badDp }, ctx);
    const final = await createRendererGateway(scope.projectId).readDoc();
    return { delivered, canvas, retried, rejected, final, modelCalls };
  }, { root });
  assert.equal(result.delivered.status, 'delivered');
  assert.equal(result.delivered.sources.director.revision, 1);
  assert.equal(result.delivered.sources.director.payload.units, undefined);
  assert.deepEqual(result.delivered.units.map(u => u.duration), [20, 20, 30]);
  const videos = result.canvas.nodes.filter(n => n.kind === 'video');
  assert.equal(videos.length, 3);
  assert.deepEqual(videos.map(n => n.meta.duration), [20, 20, 30]);
  assert.deepEqual(result.retried.nodes.map(n => n.id), result.canvas.nodes.map(n => n.id));
  assert.equal(result.final.nodes.length, result.canvas.nodes.length);
  assert.equal(result.rejected.units[0].duration, 40);
  assert(result.rejected.issues.some(i => i.message.includes('最多30秒')));
  assert.equal(result.modelCalls, 0);
  await page.screenshot({ path: path.join(output, 'canvas.png'), timeout: 5000 }).catch(() => {});
  fs.writeFileSync(path.join(output, 'results.json'), JSON.stringify({ passed: true, realElectron: true, realRendererCanvas: true,
    directorSubmissions: 1, durations: [20, 20, 30], overlongRetained: true, overlongPublished: false, retriesIdempotent: true, modelCalls: 0, temp }, null, 2));
  console.log('PASS real Electron: one director submission -> 20/20/30 canvas nodes; 40s retained without publication; no model calls.');
} catch (error) {
  fs.writeFileSync(path.join(output, 'failure.json'), JSON.stringify({ error: String(error), temp }, null, 2));
  throw error;
} finally { await app?.close(); }
