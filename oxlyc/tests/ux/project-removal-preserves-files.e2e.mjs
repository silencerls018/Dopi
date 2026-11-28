// Real built Electron, isolated from user projects/settings. No model calls.
import { _electron as electron } from 'playwright'
import { createRequire } from 'node:module'
import { createHash } from 'node:crypto'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import assert from 'node:assert/strict'
import { fileURLToPath } from 'node:url'

const require = createRequire(import.meta.url)
const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..')
const temp = fs.mkdtempSync(path.join(os.tmpdir(), 'oxlyc-removal-'))
const output = path.join(root, `.artifacts/project-removal-${Date.now()}`)
fs.mkdirSync(output, { recursive: true })
const entry = path.join(temp, 'main.cjs')
fs.writeFileSync(entry, `const {app,BrowserWindow,ipcMain}=require('electron');
app.setAppPath(${JSON.stringify(root)});
BrowserWindow.prototype.show=function(){};app.on('browser-window-created',(_event,win)=>win.hide());
const handle=ipcMain.handle.bind(ipcMain);ipcMain.handle=(channel,listener)=>handle(channel,async(...args)=>{
if(channel==='oxlyc:dreamina:status'||channel==='oxlyc:libtv:status')return{installed:false,loggedIn:false};
const payload=args[1];if(channel==='oxlyc:bots:desktop'&&['prompt.submit','groups.send','image.generate'].includes(payload?.method))throw new Error('No model work in fixture');
return listener(...args);});
require(${JSON.stringify(path.join(root, 'dist-electron/entry.js'))});`)
const env = { ...process.env, OXLYC_E2E: '1', OXLYC_E2E_ALLOW_MULTI_INSTANCE: '1', OXLYC_DESKTOP_REMOTE_DEBUGGING_PORT: '0',
  OXLYC_ELECTRON_USER_DATA_DIR: path.join(temp, 'user-data'), OXLYC_SETTINGS_DIR: path.join(temp, 'settings'),
  OXLYC_PROJECTS_DIR: path.join(temp, 'projects'), OXLYC_CAPABILITY_DIR: path.join(temp, 'capability'), HERMES_HOME: path.join(temp, 'hermes') }
delete env.ELECTRON_RUN_AS_NODE
delete env.VITE_DEV_SERVER_URL
let app, page
const checks = []
async function launch() {
  app = await electron.launch({ executablePath: require('electron'), args: [entry], cwd: root, env })
  for (const stream of [app.process().stdout, app.process().stderr]) stream?.on('data', chunk => fs.appendFileSync(path.join(output, 'main.log'), chunk))
  page = await app.firstWindow()
  page.setDefaultTimeout(30_000)
  await page.waitForLoadState('domcontentloaded')
}
async function create(input) { return page.evaluate(input => window.oxlycDesktop.projects.create(input), input) }
async function openFolder(folder) {
  fs.mkdirSync(folder, { recursive: true })
  // Supply only the native picker/confirmation result; exercise the real IPC
  // selection, folder safety check, registration and manifest loading.
  await app.evaluate(({ dialog }, folder) => {
    globalThis.__fixtureDialogs = { open: dialog.showOpenDialog, message: dialog.showMessageBox }
    dialog.showOpenDialog = async () => ({ canceled: false, filePaths: [folder] })
    dialog.showMessageBox = async () => ({ response: 1, checkboxChecked: false })
  }, folder)
  try {
    return await page.evaluate(async () => {
      const selection = await window.oxlycDesktop.workspace.selectFolder()
      if (selection.canceled) throw new Error('Fixture picker unexpectedly canceled')
      return window.oxlycDesktop.workspace.openFolder({ rootPath: selection.rootPath, initialize: true })
    })
  } finally {
    await app.evaluate(({ dialog }) => {
      dialog.showOpenDialog = globalThis.__fixtureDialogs.open
      dialog.showMessageBox = globalThis.__fixtureDialogs.message
      delete globalThis.__fixtureDialogs
    })
  }
}
async function listed() { return page.evaluate(() => window.oxlycDesktop.projects.list()) }
function seedFiles(project) {
  const dir = project.lastKnownRootPath || project.rootPath
  assert(dir && path.resolve(dir).startsWith(`${path.resolve(temp)}${path.sep}`), 'Only seed isolated fixture')
  const paths = ['assets/generated/voice.wav', 'assets/generated/frame.png', 'assets/generated/clip.mp4',
    'assets/imported/upload.wav', 'assets/imported/upload.png', 'assets/imported/upload.mp4',
    'assets/imported/upload.wav.meta.json', '1-1/audio/scene.wav', '1-1/videos/scene.mp4',
    '音乐/收藏音乐/favorite.mp3', 'exports/final.mp4', '.oxlyc/native-media/output.bin', 'notes.txt']
  const files = new Map()
  for (const relative of paths) {
    const file = path.join(dir, relative)
    fs.mkdirSync(path.dirname(file), { recursive: true })
    const data = Buffer.concat([Buffer.from(relative), Buffer.from([0, 1, 127, 128, 255])])
    fs.writeFileSync(file, data)
    files.set(file, createHash('sha256').update(data).digest('hex'))
  }
  return { dir, files }
}
function unchanged(fixture) {
  for (const [file, hash] of fixture.files) assert.equal(createHash('sha256').update(fs.readFileSync(file)).digest('hex'), hash, file)
}
async function capture(name) {
  const png = await app.evaluate(async ({ BrowserWindow }) => (await BrowserWindow.getAllWindows()[0].webContents.capturePage(undefined, { stayHidden: true, stayAwake: true })).toPNG().toString('base64'))
  fs.writeFileSync(path.join(output, name), Buffer.from(png, 'base64'))
}
try {
  await launch()
  const native = await create({ id: 'removal-native', name: '文件保留验收', payload: { script: '保留原始剧本' } })
  const nativeFiles = seedFiles(native)
  const sync = await create({ id: 'removal-sync', name: '同步移除验收' })
  const syncFiles = seedFiles(sync)
  const external = await openFolder(path.join(temp, 'external'))
  const externalFiles = seedFiles(external)
  const draft = await create({ id: 'removal-draft', name: '已有素材草稿', draft: true })
  const draftFiles = seedFiles(draft)
  await page.evaluate(() => {
    for (const key of ['oxlyc:splash:v1', 'oxlyc:journey-tour:v1']) localStorage.setItem(key, 'seen')
    localStorage.setItem('oxlyc:locale:v1', 'zh-CN')
    location.hash = '/studio'
  })
  await page.reload()
  const remove = page.getByRole('button', { name: '从项目库移除 文件保留验收', exact: true })
  await remove.click({ force: true })
  const dialog = page.getByRole('dialog', { name: '从项目库移除项目', exact: true })
  await dialog.waitFor()
  assert.match(await dialog.innerText(), /全部生成、上传和导入文件原地保留/)
  assert.match(await dialog.innerText(), /不会释放磁盘空间/)
  await page.waitForTimeout(300) // Allow the hidden window's modal animation to paint.
  await capture('confirmation.png')
  await dialog.getByRole('button', { name: '从库移除', exact: true }).click()
  await dialog.waitFor({ state: 'hidden' })
  await remove.waitFor({ state: 'hidden' })
  assert(!(await listed()).some(p => p.id === native.id))
  unchanged(nativeFiles)
  checks.push('real-library-removal-and-confirmation', 'all-native-file-hashes-preserved')
  const syncResult = await page.evaluate(id => window.oxlycDesktop.projects.delete(id), sync.id)
  assert.equal(syncResult.deleted, false)
  assert.equal(syncResult.preservedPath, syncFiles.dir)
  const externalResult = await page.evaluate(id => window.oxlycDesktop.projects.deleteAsync(id), external.id)
  assert.equal(externalResult.deleted, false)
  assert.equal(externalResult.preservedPath, externalFiles.dir)
  unchanged(syncFiles); unchanged(externalFiles)
  checks.push('synchronous-fallback-preserves-files', 'external-folder-preserves-files')
  await app.close(); app = null
  await launch()
  const afterRestart = await listed()
  for (const project of [native, sync, external]) assert(!afterRestart.some(p => p.id === project.id))
  assert(afterRestart.some(p => p.id === draft.id), 'Startup GC must retain draft with files')
  for (const fixture of [nativeFiles, syncFiles, externalFiles, draftFiles]) unchanged(fixture)
  checks.push('removed-projects-stay-removed-after-restart', 'startup-gc-keeps-draft-files')
  const reopened = await openFolder(nativeFiles.dir)
  assert.equal(reopened.id, native.id)
  assert.deepEqual(reopened.payload, native.payload)
  unchanged(nativeFiles)
  checks.push('explicit-reopen-restores-project-and-files')
  fs.writeFileSync(path.join(output, 'result.json'), JSON.stringify({ checks, temp, verifiedFiles: 52, modelCalls: 0 }, null, 2))
  console.log(JSON.stringify({ status: 'PASS', checks, output }, null, 2))
} catch (error) {
  if (app) await capture('failure.png').catch(() => {})
  throw error
} finally { if (app) await app.close() }
