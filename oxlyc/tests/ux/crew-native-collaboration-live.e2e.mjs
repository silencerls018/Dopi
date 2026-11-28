// Opt-in paid-model acceptance. Real Electron + native Hermes DMs + real canvas.
// Isolated homes/projects; no authored role payloads or mocked model responses.
import { _electron as electron } from 'playwright';
import { createRequire } from 'node:module';
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import assert from 'node:assert/strict';
import { parse, stringify } from 'yaml';
import { assertCrewCanvasPreserved } from './crew-native-delivery-verify.mjs';

const require = createRequire(import.meta.url), root = process.cwd();
const output = path.resolve(process.env.OXLYC_CREW_LIVE_OUTPUT || `.artifacts/crew-native-live-${Date.now()}`);
const sourceHome = path.resolve(root, '../.runtime/hermes-home'), hermesHome = path.join(output, 'hermes');
fs.mkdirSync(output, { recursive: true });
const defaultScenario = {
  title: '剧组原生协作验收',
  prompt: '走完整创作流程，不走美术，只交付画布视频提示词草稿，不生成图片或视频。1-1 夜内・值班室。林夏站在木桌边合上蓝色文件夹。陈舟站在门口。林夏（轻声）：把门关上。陈舟轻轻关上木门，转向林夏。陈舟：现在说吧。林夏握着蓝色文件夹，抬眼看陈舟。',
  expectedDialogue: ['把门关上。', '现在说吧。'],
};
function readScenario(input) {
  const value = !input?.trim() ? defaultScenario : JSON.parse(input.trim().startsWith('{') ? input : fs.readFileSync(path.resolve(input), 'utf8').replace(/^\uFEFF/, ''));
  assert(value && typeof value === 'object' && !Array.isArray(value), 'Scenario must be a JSON object or a path to one');
  assert(typeof value.title === 'string' && value.title.trim(), 'Scenario title must be nonempty text');
  assert(typeof value.prompt === 'string' && value.prompt.trim(), 'Scenario prompt must be nonempty text');
  assert(Array.isArray(value.expectedDialogue) && value.expectedDialogue.every(line => typeof line === 'string' && line.trim()), 'Scenario expectedDialogue must be an array of nonempty strings');
  assert.equal(new Set(value.expectedDialogue).size, value.expectedDialogue.length, 'Scenario expectedDialogue must not contain duplicates');
  for (const line of value.expectedDialogue) assert(value.prompt.includes(line), 'Every expected dialogue passage must occur verbatim in the request');
  return { title: value.title.trim(), prompt: value.prompt, expectedDialogue: [...value.expectedDialogue] };
}
// Evidence never contains credential/configuration objects or tool arguments/results.
const redact = value => String(value ?? '').replace(/\bBearer\s+[^\s"'<>]+/gi, 'Bearer [REDACTED]')
  .replace(/\bsk-[a-z0-9_-]{12,}/gi, '[REDACTED]')
  .replace(/((?:api[_-]?key|access[_-]?token|authorization|password|secret)\s*["']?\s*[:=]\s*["']?)[^\s,"'\n}]+/gi, '$1[REDACTED]');
const writeJson = (name, value) => fs.writeFileSync(path.join(output, name), JSON.stringify(value, null, 2));
let app, page, projectRoot, rpc, session, state, scenario, deployment, failure;
let stateNumber = 0, lastStateDigest = '', finalDirectorSnapshot;
const projectId = 'crew-native-live-' + Date.now();
function saveStateEvidence(current) {
  if (!current) return;
  const body = JSON.stringify(current, null, 2), hash = crypto.createHash('sha256').update(body).digest('hex');
  if (hash === lastStateDigest) return;
  lastStateDigest = hash;
  fs.mkdirSync(path.join(output, 'states'), { recursive: true });
  fs.writeFileSync(path.join(output, 'states', `${String(++stateNumber).padStart(4, '0')}.json`), body);
  fs.writeFileSync(path.join(output, 'latest-state.json'), body);
  fs.mkdirSync(path.join(output, 'payloads'), { recursive: true });
  for (const role of ['director', 'acting', 'cinematography', 'art']) {
    if (current.sources?.[role]) writeJson(`payloads/${role}.json`, current.sources[role].payload);
  }
  const firstDelivery = path.join(output, 'first-delivery.json');
  if (current.status === 'delivered' && !fs.existsSync(firstDelivery)) fs.writeFileSync(firstDelivery, body, { flag: 'wx' });
}
async function generationCount() {
  return app ? await app.evaluate(() => globalThis.__crewBlockedGenerationCount ?? 0) : 0;
}
async function saveFailure(error) {
  const evidenceErrors = [];
  let blockedGenerationCount;
  try { saveStateEvidence(state); } catch (e) { evidenceErrors.push(redact(e)); }
  try { blockedGenerationCount = await generationCount(); } catch (e) { evidenceErrors.push(redact(e)); }
  writeJson('failure.json', { passed: false, projectId, projectRoot, output, error: redact(error), stack: redact(error?.stack), status: state?.status, issues: state?.issues, blockedGenerationCount, evidenceErrors });
}
try {
assert.equal(process.env.OXLYC_LIVE_MODEL_TEST, '1', 'Explicit live-model opt-in required');
assert(!fs.existsSync(path.join(output, 'run.json')), 'Use a fresh isolated output directory; this runner does not resume earlier tests');
scenario = readScenario(process.env.OXLYC_CREW_LIVE_SCENARIO);
fs.writeFileSync(path.join(output, 'request.txt'), scenario.prompt, 'utf8');
writeJson('scenario.json', scenario);
// Provisioning reconciles custom provider keys against this catalog. A blank
// isolated catalog would retire them as unused even when .env was copied.
const settings = path.join(output, 'settings');
fs.mkdirSync(settings, { recursive: true });
const sourceSettings = process.env.OXLYC_LIVE_SETTINGS_DIR || path.join(process.env.APPDATA, 'Oxlyc');
fs.copyFileSync(path.join(sourceSettings, 'model-catalog.json'), path.join(settings, 'model-catalog.json'));
// Electron safeStorage's DPAPI-wrapped key lives in Local State. Copy that key
// into this private test profile so the catalog can decrypt on the same host.
const sourceState = JSON.parse(fs.readFileSync(path.join(sourceSettings, 'Local State'), 'utf8'));
fs.mkdirSync(path.join(output, 'user-data'), { recursive: true });
fs.writeFileSync(path.join(output, 'user-data/Local State'), JSON.stringify({ os_crypt: sourceState.os_crypt }));
const roles = { 'film-director': 'film-directing', gaffer: 'acting-direction', cinematographer: 'cinematography', 'production-designer': 'production-design' };
for (const profile of ['default', 'oxlyc', ...Object.keys(roles)]) {
  const rel = profile === 'default' ? '' : `profiles/${profile}`, target = path.join(hermesHome, rel);
  fs.mkdirSync(target, { recursive: true });
  for (const name of ['config.yaml', '.env', 'profile.yaml']) {
    const source = path.join(sourceHome, rel, name);
    if (fs.existsSync(source)) fs.copyFileSync(source, path.join(target, name));
  }
  if (roles[profile]) {
    const config = parse(fs.readFileSync(path.join(target, 'config.yaml'), 'utf8'));
    config.auxiliary = { ...config.auxiliary, background_review: { ...config.auxiliary?.background_review, enabled: false } };
    config.skills = { ...config.skills, write_approval: true, external_dirs: [] };
    config.plugins = { ...config.plugins, isolation: 'host' };
    fs.writeFileSync(path.join(target, 'config.yaml'), stringify(config));
    fs.cpSync(path.join(root, 'resources/film-crew-profiles-v2/profiles', profile, 'skills'), path.join(target, 'skills'), { recursive: true });
  }
}
const digestSkills = () => {
  const result = {};
  for (const [role, skill] of Object.entries(roles)) {
    const dir = path.join(hermesHome, 'profiles', role, 'skills', skill);
    for (const rel of fs.readdirSync(dir, { recursive: true })) {
      const file = path.join(dir, rel);
      if (fs.statSync(file).isFile() && !rel.includes('__pycache__')) result[`${role}/${rel}`] = crypto.createHash('sha256').update(fs.readFileSync(file)).digest('hex');
    }
  }
  return result;
};
deployment = JSON.parse(fs.readFileSync(path.resolve(root, '../.runtime/hermes-deployment.json'), 'utf8'));
const entry = path.join(output, 'main.cjs');
fs.writeFileSync(entry, `const{app,BrowserWindow}=require('electron');app.setAppPath(${JSON.stringify(root)});BrowserWindow.prototype.show=function(){};app.on('browser-window-created',(_e,w)=>w.hide());globalThis.__crewRequire=require;
globalThis.__crewBlockedGenerationCount=0;
const dispatcher=require(${JSON.stringify(path.join(root, 'dist-electron/capabilityCore/dispatcher.js'))});
const originalDispatch=dispatcher.dispatch;
dispatcher.dispatch=async function(method,...args){if(method==='generate'){globalThis.__crewBlockedGenerationCount++;throw new Error('Media generation is disabled for this isolated creative-flow acceptance');}return originalDispatch.call(this,method,...args);};
require(${JSON.stringify(path.join(root, 'dist-electron/main.js'))});`);
const env = { ...process.env, OXLYC_E2E: '1', OXLYC_E2E_ALLOW_MULTI_INSTANCE: '1',
  OXLYC_ELECTRON_USER_DATA_DIR: path.join(output, 'user-data'), OXLYC_SETTINGS_DIR: path.join(output, 'settings'),
  OXLYC_PROJECTS_DIR: path.join(output, 'projects'), HERMES_HOME: hermesHome, HERMES_GATEWAY_LOCK_DIR: path.join(output, 'gateway-locks'),
  OXLYC_HERMES_PROFILE: 'oxlyc', OXLYC_DESKTOP_REMOTE_DEBUGGING_PORT: '0',
  OXLYC_HERMES_SOURCE_DIR: path.resolve(root, '../.runtime/hermes-agent-sources', deployment.sha),
  OXLYC_HERMES_PYTHON: path.resolve(root, '../.runtime', deployment.venvDirectory, 'Scripts/python.exe') };
for (const name of ['ELECTRON_RUN_AS_NODE', 'VITE_DEV_SERVER_URL', 'OXLYC_DESKTOP_DEV', 'HERMES_PROFILE', 'OXLYC_DISABLE_CAPABILITY_CORE']) delete env[name];
  app = await electron.launch({ executablePath: require('electron'), args: [entry], cwd: root, env, timeout: 90_000 });
  page = await app.firstWindow(); await page.waitForLoadState('domcontentloaded');
  await page.waitForFunction(() => !!window.oxlycDesktop?.projects);
  await page.evaluate(async ({ id, title }) => {
    await window.oxlycDesktop.projects.create({ id, name: title, payload: { generationCanvas: { nodes: [], edges: [], groups: [], selectedNodeIds: [] } } });
    for (const key of ['oxlyc:splash:v1', 'oxlyc:journey-tour:v1']) localStorage.setItem(key, 'seen');
    location.hash = '/studio?projectId=' + id;
  }, { id: projectId, title: scenario.title });
  await page.getByRole('button', { name: '画布', exact: true }).click();
  await page.locator('.generation-canvas-v2__stage').waitFor({ timeout: 30_000 });
  await page.locator('.canvas-loading-boundary[aria-busy="false"]').waitFor({ timeout: 30_000 });
  const request = data => page.evaluate(({ projectId, data }) => window.oxlycDesktop.bots.desktop(projectId, data), { projectId, data });
  const prepared = await request({ kind: 'prepare' });
  projectRoot = prepared.projectRoot;
  assert(typeof projectRoot === 'string' && path.resolve(projectRoot).toLowerCase().startsWith(path.resolve(output, 'projects').toLowerCase() + path.sep), 'Live project escaped the isolated projects directory');
  fs.writeFileSync(path.join(output, 'run.json'), JSON.stringify({ projectId, projectRoot, output }, null, 2));
  rpc = async (profile, method, params = {}) => {
    const result = await request({ kind: 'rpc', profile, resetAt: prepared.resetAt, method, params: { ...params, profile }, timeoutMs: 180_000 });
    if (result?.__oxlycRpcError) throw new Error(result.__oxlycRpcError.message);
    return result;
  };
  session = await rpc('film-director', 'session.create', { title: scenario.title });
  const beforeSkills = digestSkills();
  fs.writeFileSync(path.join(output, 'skills-before.json'), JSON.stringify(beforeSkills, null, 2));
  await rpc('film-director', 'prompt.submit', { session_id: session.session_id, text: scenario.prompt });
  console.log('LIVE_STARTED', JSON.stringify({ projectId, projectRoot, session: session.session_id }));
  let previous = '', settled = 0;
  const deadline = Date.now() + 20 * 60_000;
  let tick = 0;
  while (Date.now() < deadline) {
    if (++tick % 3 === 0 && !state) {
      const resumed = await rpc('film-director', 'session.resume', { session_id: session.stored_session_id || session.session_id });
      if (!resumed.running && resumed.messages?.some(row => row.role === 'assistant')) {
        throw new Error('Director stopped before starting a production; inspect isolated native logs');
      }
    }
    const dir = path.join(projectRoot, '.oxlyc/crew-deliveries');
    const files = fs.existsSync(dir) ? fs.readdirSync(dir).map(name => path.join(dir, name, 'state.json')).filter(file => fs.existsSync(file)) : [];
    assert(files.length <= 1, 'A single scene must not create replacement runs');
    state = files.length ? JSON.parse(fs.readFileSync(files[0], 'utf8')) : undefined;
    saveStateEvidence(state);
    const status = JSON.stringify({ status: state?.status, roles: Object.keys(state?.sources || {}), updatedAt: state?.updatedAt });
    if (status !== previous) { console.log('LIVE_PROGRESS', status); previous = status; settled = 0; }
    if (state?.status === 'delivered') {
      const resumed = await rpc('film-director', 'session.resume', { session_id: session.stored_session_id || session.session_id });
      finalDirectorSnapshot = resumed;
      if (!resumed.running && ++settled >= 6) break;
      if (resumed.running) settled = 0;
    } else settled = 0;
    await new Promise(resolve => setTimeout(resolve, 10_000));
  }
  const blockedGenerationCount = await generationCount();
  writeJson('final-state.json', state ?? null);
  writeJson('final-status.json', { projectId, projectRoot, status: state?.status, issues: state?.issues, roles: Object.keys(state?.sources || {}), revisions: Object.fromEntries(Object.entries(state?.sources || {}).map(([role, source]) => [role, source.revision])), sessionId: session.stored_session_id || session.session_id, directorRunning: finalDirectorSnapshot?.running, settledPolls: settled, blockedGenerationCount });
  assert.equal(state?.status, 'delivered', 'Real crew did not reach canvas delivery');
  assert(settled >= 6, 'Delivery must remain settled after native replies finish');
  assert.deepEqual(Object.keys(state.sources).sort(), ['acting', 'cinematography', 'director']);
  assert.deepEqual(digestSkills(), beforeSkills, 'Creative task changed shared skills');
  const record = await page.evaluate(id => window.oxlycDesktop.projects.read(id), projectId);
  const payload = record.payload;
  const snapshots = [payload.generationCanvas, ...(payload.generationCanvases || []).map(row => row.snapshot)];
  const nodes = [...new Map(snapshots.flatMap(s => s?.nodes || []).map(node => [node.id, node])).values()];
  const videos = nodes.filter(node => node.kind === 'video');
  assert(videos.length > 0, 'No persisted video prompt node');
  assert(videos.every(node => node.status === 'idle' && !node.result), 'Draft acceptance must not generate media');
  const text = videos.map(node => node.prompt).join('\n');
  const dialogueOccurrences = Object.fromEntries(scenario.expectedDialogue.map(line => [line, text.split(line).length - 1]));
  for (const count of Object.values(dialogueOccurrences)) assert.equal(count, 1, 'Dialogue must survive exactly once');
  fs.writeFileSync(path.join(output, 'delivery.json'), JSON.stringify({ state, videos }, null, 2));
  await page.reload();
  await page.locator('.generation-canvas-v2__stage').waitFor({ timeout: 30_000 });
  const reopened = await page.evaluate(id => window.oxlycDesktop.projects.read(id), projectId);
  assertCrewCanvasPreserved(record.payload.generationCanvas, reopened.payload.generationCanvas);
  await page.screenshot({ path: path.join(output, 'canvas-delivered.png'), timeout: 15_000 });
  fs.writeFileSync(path.join(output, 'result.json'), JSON.stringify({ passed: true, projectId, output,
    roles: Object.keys(state.sources), videoNodes: videos.length, stableSkills: true, reloadPreservedCanvas: true,
    noMediaGenerated: true, blockedGenerationCount, generationGuardEnabled: true, dialogueOccurrences }, null, 2));
  console.log('PASS real native BOT collaboration, stable skills, persisted/reloaded canvas', JSON.stringify({ projectId, output, videoNodes: videos.length }));
} catch (error) {
  failure = error;
  try { await saveFailure(error); }
  catch (evidenceError) { console.error('Could not save failure evidence:', redact(evidenceError)); }
  if (error instanceof Error) {
    error.message = redact(error.message);
    if (error.stack) error.stack = redact(error.stack);
  }
  throw error;
} finally {
  try { await app?.close(); }
  catch (error) {
    if (!failure) { await saveFailure(error); throw error; }
    writeJson('close-failure.json', { error: redact(error) });
  }
}
