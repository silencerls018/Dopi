// Isolated real Electron acceptance: trusted creative work -> dispatcher ->
// renderer gateway -> canvas. Fixed authored fixtures; never a paid model call.
import { _electron as electron } from 'playwright';
import { createRequire } from 'node:module';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import assert from 'node:assert/strict';

const require = createRequire(import.meta.url), root = process.cwd();
const { CREW_SOUND_POLICY } = require(path.join(root, 'dist-electron/shared/crewSoundPolicy.js'));
const temp = fs.mkdtempSync(path.join(os.tmpdir(), 'oxlyc-crew-creative-only-'));
const output = path.join(root, '.artifacts/crew-creative-only-delivery');
fs.mkdirSync(output, { recursive: true });
const entry = path.join(temp, 'main.cjs');
fs.writeFileSync(entry, `const {app,BrowserWindow,ipcMain}=require('electron');
app.setAppPath(${JSON.stringify(root)});BrowserWindow.prototype.show=function(){};app.on('browser-window-created',(_event,win)=>win.hide());
globalThis.__crewRequire=require;
const {HermesRuntimeManager}=require(${JSON.stringify(path.join(root, 'dist-electron/ai/hermes/runtimeManager.js'))});
HermesRuntimeManager.prototype.start=async function(){return undefined};
const handle=ipcMain.handle.bind(ipcMain);ipcMain.handle=(channel,listener)=>handle(channel,async(...args)=>{
if(channel==='oxlyc:dreamina:status'||channel==='oxlyc:libtv:status')return{installed:false,loggedIn:false};return listener(...args)});
require(${JSON.stringify(path.join(root, 'dist-electron/main.js'))});`);
const env = { ...process.env, OXLYC_E2E: '1', OXLYC_E2E_ALLOW_MULTI_INSTANCE: '1', OXLYC_DISABLE_CAPABILITY_CORE: '1',
  OXLYC_ELECTRON_USER_DATA_DIR: path.join(temp, 'user-data'), OXLYC_SETTINGS_DIR: path.join(temp, 'settings'),
  OXLYC_PROJECTS_DIR: path.join(temp, 'projects'), HERMES_HOME: path.join(temp, 'hermes'),
  OXLYC_HERMES_PROFILE: 'oxlyc', OXLYC_DESKTOP_REMOTE_DEBUGGING_PORT: '0' };
for (const key of ['ELECTRON_RUN_AS_NODE', 'VITE_DEV_SERVER_URL', 'OXLYC_DESKTOP_DEV', 'HERMES_PROFILE']) delete env[key];
let app, page;
try {
  app = await electron.launch({ executablePath: require('electron'), args: [entry], cwd: root, env, timeout: 60000 });
  page = await app.firstWindow();
  await page.waitForLoadState('domcontentloaded');
  await page.waitForFunction(() => Boolean(window.oxlycDesktop?.projects), undefined, { timeout: 30000 });
  await page.evaluate(async () => {
    await window.oxlycDesktop.projects.create({ id: 'crew-creative-only-test', name: '纯创作交付验收', payload: { generationCanvas: { nodes: [], edges: [], groups: [], selectedNodeIds: [] } } });
    for (const key of ['oxlyc:splash:v1', 'oxlyc:journey-tour:v1']) localStorage.setItem(key, 'seen');
    location.hash = '/studio?projectId=crew-creative-only-test';
  });
  await page.getByRole('button', { name: '画布', exact: true }).click();
  await page.locator('.generation-canvas-v2__stage').waitFor({ timeout: 30000 });
  await page.locator('.canvas-loading-boundary[aria-busy="false"]').waitFor({ timeout: 30000 });
  const result = await app.evaluate(async (_electron, { root, temp }) => {
    const req = globalThis.__crewRequire;
    const fs = req('node:fs'), path = req('node:path');
    const { dispatch } = req(root + '/dist-electron/capabilityCore/dispatcher.js');
    const { createRendererGateway } = req(root + '/dist-electron/capabilityCore/gateway.js');
    const { projectDirById } = req(root + '/dist-electron/projects/repository.js');
    const { readWork } = req(root + '/dist-electron/capabilityCore/crewWorkStore.js');
    const { deliveryDirectory, readState, saveState } = req(root + '/dist-electron/capabilityCore/crewDeliveryStore.js');
    const projectId = 'crew-creative-only-test', projectRoot = projectDirById(projectId);
    if (!projectRoot || !path.resolve(projectRoot).toLowerCase().startsWith(path.resolve(temp, 'projects').toLowerCase() + path.sep)) throw new Error('Fixture project escaped isolated projects directory');
    const script = '雨夜室内。甲站在门边，乙坐在桌旁，手握茶杯。\n甲：你还走吗？\n乙握紧茶杯，停顿后回答：不走了。';
    fs.writeFileSync(path.join(projectRoot, 'script.md'), script, 'utf8');
    let modelCalls = 0, lostReplies = 0, injectLostReply = false;
    const actual = createRendererGateway(projectId);
    const gateway = { ...actual, confirmPlan: async () => true, confirmSpend: async () => { modelCalls++; throw new Error('Must never spend'); },
      apply: async (...args) => { await actual.apply(...args); if (injectLostReply) { injectLostReply = false; lostReplies++; throw new Error('fixture: successful renderer apply reply lost'); } } };
    const ctx = { makeGateway: id => { if (id !== projectId) throw new Error('Unexpected project'); return gateway; }, runTask: async () => { modelCalls++; throw new Error('Must not generate'); } };
    // Identities below simulate the trusted native project hook, not model payload fields.
    const call = (role, action, params = {}) => dispatch('crew.work', { projectId, role, sessionId: `fixture-${role}`, turnId: `turn-${role}`, action, ...params }, ctx);
    let initial;
    for (let i = 0; i < 40; i++) {
      initial = await actual.readDoc();
      if (initial.capabilityCanvasId) break;
      await new Promise(resolve => setTimeout(resolve, 200));
    }
    if (!initial?.capabilityCanvasId) throw new Error('Real renderer canvas did not hydrate');
    const started = await call('director', 'start', { source: { path: 'script.md', startLine: 1, endLine: 3 }, sceneLabel: '雨夜去留' });
    const directorPayload = {
      handoff: { synopsis: '甲询问去留，乙作出留下的决定。', notes: '甲借去留确认关系；乙用握杯和停顿承载决定形成的过程，回答后松手。',
        analysis: [{ source: { startLine: 2, endLine: 3 }, interpretation: '甲表面问是否离开，真正需要确认对方的选择；乙的停顿是作决定。', intent: '先让观众看见乙握杯的变化，再听见回答，句后保留松手的反应。', parentShotIds: ['D2'] }] },
      parentShotIds: ['D1', 'D2'],
      contexts: [{ id: 'room', title: '雨夜去留', air: '清透', activity: '窗帘静止', ambience: '窗外雨声', score: '低音弦乐全段铺底。', positions: '甲在入口门边，乙坐在木桌旁，乙右手握素白茶杯', axis: '入口门与木桌连线，机位在窗这一侧', eyelines: '甲看乙；乙看向素白茶杯', references: [{ name: '雨夜房间', assetRequired: true, category: 'scene', description: '雨夜室内，入口门、木桌、窗的关系明确' }] }],
      shotBriefs: [{ id: 'D1', contextId: 'room', summary: '甲在门边询问乙是否离开。' }, { id: 'D2', contextId: 'room', summary: '乙握紧茶杯，停顿后回答甲的问题。' }],
    };
    const directed = await call('director', 'submit', { workRef: started.workRef, payload: directorPayload });
    const actingView = await call('acting', 'read', { workRef: directed.workRef });
    const art = await call('art', 'submit', { workRef: directed.workRef, payload: { assets: [{ id: 'room', name: '雨夜房间', variant: '', view: '全貌', category: 'scene', description: '室内木桌与入口门隔空相对，侧墙有窗，木桌旁放一张木椅。', prompt: '雨夜室内，门与桌隔空相对，窗在轴线一侧，木桌上有素白茶杯，暖色侧光。' }] } });
    const actingPayload = { events: [{ id: 'E1', parentShotId: 'D1', text: '甲看着乙，低声问：“你还走吗？”' }, { id: 'E2', parentShotId: 'D2', text: '乙握紧茶杯，短暂停住，抬眼看向甲，低声回答：“不走了。”尾音落下，右手松开杯柄。' }] };
    const acted = await call('acting', 'submit', { workRef: directed.workRef, payload: actingPayload });
    const photographyView = await call('cinematography', 'read', { workRef: acted.workRef });
    const dpPayload = { shots: [
      { id: 'S1', parentShotId: 'D1', eventIds: ['E1'], title: '甲询问去留·近景', summary: '甲询问乙是否离开。', duration: 3, lens: '50mm，浅景深', focus: '保持焦点在甲的眼睛', cameraPosition: '入口门内侧，朝向甲正面', opening: '甲站在入口门边看着乙；乙坐在木桌旁，乙右手握素白茶杯。', framing: '甲的近景，入口门框在画右', foreground: '入口门框边缘虚化', midground: '甲的眼睛清晰', background: '木桌边的乙虚化', movement: '轻微手持，保持入口门内侧机位', endFraming: '停在甲等待回应的眼睛', sound: '甲画内同期说话，乙不开口；无新增拟音', lighting: '暖色侧光照亮甲半张脸', lightingChange: '保持暖色侧光稳定' },
      { id: 'S2', parentShotId: 'D2', eventIds: ['E2'], title: '乙决定留下·手部特写至近景', summary: '乙握紧素白茶杯，停顿后决定留下。', duration: 5, lens: '85mm，浅景深', focus: '焦点从乙握素白茶杯的右手转到乙的眼睛', cameraPosition: '木桌靠窗一侧，朝向乙的右手与侧脸', opening: '乙坐在木桌旁，乙右手握素白茶杯；甲站在入口门边看着乙。', framing: '由乙右手细节过渡至乙面部近景', foreground: '木桌桌角虚化', midground: '乙的右手与脸依次清晰', background: '入口门边的甲虚化', movement: '轻微手持，随乙抬眼缓慢上摇至面部', endFraming: '落在乙望向甲的眼睛', sound: '乙抬眼后画内同期说话，甲不开口；无新增拟音', lighting: '暖色侧逆光勾出乙的侧脸', lightingChange: '保持暖色侧逆光稳定' },
    ], groups: [{ id: 'G1', shotIds: ['S1', 'S2'] }] };
    injectLostReply = true;
    const photographed = await call('cinematography', 'submit', { workRef: acted.workRef, payload: dpPayload });
    const canvas = await actual.readDoc();
    const work = readWork(projectRoot, projectId, photographed.workRef);
    const persisted = readState(deliveryDirectory(work.scope), work.scope);
    // A delayed identical submission must remain idempotent even with the old fixed workRef.
    const repeated = await call('cinematography', 'submit', { workRef: acted.workRef, payload: dpPayload });
    const afterRepeat = await actual.readDoc();
    const changed = structuredClone(dpPayload); changed.shots[0].movement = '迟到稿尝试覆盖较新创作';
    const stale = await call('cinematography', 'submit', { workRef: acted.workRef, payload: changed });
    const finalCanvas = await actual.readDoc();
    const { parseSwsPromptLayout } = req(root + '/dist-electron/kanban/swsPromptLayout.js');
    const parsedTemplate = parseSwsPromptLayout(finalCanvas.nodes.find(node => node.kind === 'video').prompt);
    // Simulate an interrupted delivery receipt in this isolated project, then exercise
    // the production recovery helper against the actual renderer readiness guard.
    const interrupted = readState(deliveryDirectory(work.scope), work.scope);
    interrupted.status = 'delivery_pending';
    interrupted.deliveryAttempt.phase = 'pending'; interrupted.deliveryAttempt.attempts = 1;
    saveState(deliveryDirectory(work.scope), interrupted);
    const { resumeCrewDeliveryWhenReady } = req(root + '/dist-electron/capabilityCore/crewDeliveryResume.js');
    const { resumePendingCrewDeliveries } = req(root + '/dist-electron/capabilityCore/crewDelivery.js');
    const { requestRenderer } = req(root + '/dist-electron/capabilityCore/rendererBridge.js');
    await resumeCrewDeliveryWhenReady(projectId, () => true, requestRenderer,
      (id, recoveryGateway, current) => resumePendingCrewDeliveries(id, recoveryGateway, undefined, current));
    const recovered = readState(deliveryDirectory(work.scope), work.scope), recoveredCanvas = await actual.readDoc();
    return { started, directed, actingView, art, acted, photographyView, photographed, canvas, persisted, repeated, afterRepeat, stale, finalCanvas, recovered, recoveredCanvas, modelCalls, lostReplies, parsedTemplate,
      authoredKeys: { director: Object.keys(directorPayload), acting: Object.keys(actingPayload), cinematography: Object.keys(dpPayload) } };
  }, { root, temp });
  assert.equal(result.photographed.status, 'waiting_assets');
  assert.deepEqual(result.photographed.deliveredUnits, ['G1']);
  assert.deepEqual(result.photographed.waitingAssets, ['room']);
  assert.equal(result.persisted.deliveryAttempt.attempts, 2);
  assert.equal(result.persisted.deliveryAttempt.phase, 'complete');
  assert.equal(result.persisted.sources.director.revision, 1);
  assert.equal(result.persisted.sources.director.payload.templateVersion, 2);
  assert.equal(result.persisted.sources.cinematography.payload.templateVersion, 2);
  assert(result.parsedTemplate);
  assert.match(result.persisted.sources.director.payload.planVersion, /^plan-/);
  assert.equal(result.lostReplies, 1);
  assert.equal(result.modelCalls, 0);
  assert.equal(result.canvas.nodes.filter(node => node.kind === 'video').length, 1);
  assert.equal(result.canvas.nodes.filter(node => node.kind === 'image').length, 1);
  assert.equal(result.canvas.edges.length, 1);
  assert.deepEqual(result.afterRepeat.nodes.map(node => node.id), result.canvas.nodes.map(node => node.id));
  assert.equal(result.afterRepeat.edges.length, 1);
  assert.equal(result.stale.status, 'stale_submission');
  assert.deepEqual(result.finalCanvas.nodes, result.afterRepeat.nodes);
  assert.equal(result.recovered.status, 'waiting_assets');
  assert.equal(result.recovered.deliveryAttempt.phase, 'complete');
  assert.equal(result.recovered.deliveryAttempt.attempts, 2);
  assert.deepEqual(result.recoveredCanvas.nodes, result.finalCanvas.nodes);
  assert.equal(result.recoveredCanvas.edges.length, 1);
  const trace = result.photographed.analysis[0];
  assert.equal(trace.source.quote, '甲：你还走吗？\n乙握紧茶杯，停顿后回答：不走了。');
  assert.deepEqual(trace.performance.map(event => event.id), ['E2']);
  assert.deepEqual(trace.cinematography.map(shot => shot.id), ['S2']);
  assert(result.actingView.content.includes('准确原文'));
  assert(result.photographyView.content.includes('E2'));
  assert(!result.photographyView.content.includes('# 本场准确原文'));
  for (const keys of Object.values(result.authoredKeys)) for (const technical of ['planVersion', 'actingRevision', 'revision', 'projectId', 'sceneId', 'runId']) assert(!keys.includes(technical));
  const video = result.canvas.nodes.find(node => node.kind === 'video');
  assert.equal(result.canvas.nodes.find(node => node.kind === 'image').title, '雨夜房间');
  assert(video.prompt.includes('- @雨夜房间 雨夜房间：'));
  assert(!video.prompt.includes('（文字设定）'));
  assert.equal(video.meta.duration, 8);
  assert.equal(video.prompt.split('你还走吗？').length - 1, 1);
  assert.equal(video.prompt.split('不走了。').length - 1, 1);
  assert(!video.prompt.includes('真正需要确认对方的选择'));
  assert(video.prompt.includes('焦段与焦点 / Lens & Focus'));
  assert(video.prompt.includes('机位与运镜 / Camera Position & Movement'));
  assert(video.prompt.includes('声音细节 / Sound Details'));
  assert.equal(video.prompt.split(CREW_SOUND_POLICY).length - 1, 1);
  assert(!video.prompt.includes('配乐 / Score'));
  assert(!video.prompt.includes('低音弦乐全段铺底'));
  assert.equal(result.persisted.sources.director.payload.contexts[0].score, '低音弦乐全段铺底。');
  assert.equal((video.prompt.match(/起幅参考[：:]/g) ?? []).length, 2);
  assert(!/同上一镜|上一镜|下一镜|上一组/.test(video.prompt));
  // Keyboard activation avoids the hover-expanded asset sidebar intercepting a screenshot-only pointer click.
  await page.getByRole('button', { name: '适应视图', exact: true }).press('Enter');
  await page.locator(`.generation-canvas-v2-node[data-node-id="${video.id}"]`).waitFor({ state: 'visible', timeout: 10000 });
  await page.waitForTimeout(400); // Allow the actual fit-view animation to settle for the evidence image.
  await page.screenshot({ path: path.join(output, 'canvas.png'), timeout: 5000 });
  const evidence = { passed: true, realElectron: true, realRendererCanvas: true, fourRoleCreativePayloadsOnly: true,
    originalSourceCitationVerified: true, analysisToPerformanceToCamera: true, sameRoleLateWriteRejected: true,
    replyLossRecoveredAutomatically: true, hydratedRendererRecovery: true, retriesIdempotent: true, videoDrafts: 1, imageDrafts: 1,
    referenceEdges: 1, durationSeconds: 8, modelCalls: 0, lossInjections: 1, standaloneTemplateVersion: 2, explicitOpeningPerShot: true, dialogueOnlyInPerformance: true, fixedSoundPolicy: true, legacyScorePreservedButNotEmitted: true, temp };
  fs.writeFileSync(path.join(output, 'results.json'), JSON.stringify(evidence, null, 2));
  console.log('PASS real Electron: creative-only four-role submissions -> verified 8s video draft and asset link; source/analysis trace; lost reply recovered; stale overwrite rejected; zero model calls.');
} catch (error) {
  await page?.screenshot({ path: path.join(output, 'failure.png'), timeout: 5000 }).catch(() => {});
  const pageText = await page?.evaluate(() => document.body.innerText.slice(0, 5000)).catch(() => undefined);
  fs.writeFileSync(path.join(output, 'failure.json'), JSON.stringify({ error: String(error), stack: error?.stack, temp, pageText }, null, 2));
  throw error;
} finally {
  // Only close the isolated Electron process launched by this harness.
  await app?.close();
}
