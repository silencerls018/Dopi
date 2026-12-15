// Test the shipped bundle in a fresh user directory and the real Electron
// protocol. No production library is read or modified.
const assert = require('node:assert/strict')
const fs = require('node:fs')
const os = require('node:os')
const path = require('node:path')
const { app, BrowserWindow, net, protocol } = require('electron')
const root = fs.mkdtempSync(path.join(os.tmpdir(), 'oxlyc-prompt-media-smoke-'))
process.env.OXLYC_SETTINGS_DIR = root
app.setPath('userData', root)
protocol.registerSchemesAsPrivileged([
  { scheme: 'oxlyc-local', privileges: { standard: true, secure: true, supportFetchAPI: true, stream: true, corsEnabled: true } },
])

let window
let exitCode = 0
void app.whenReady().then(async () => {
  require('../dist-electron/protocol/localProtocol.js').registerLocalProtocol()
  const { syncSharedPrompts } = require('../dist-electron/promptLibrary/userPromptStore.js')
  const { sharedPromptBundlePath } = require('../dist-electron/promptLibrary/sharedPromptBundle.js')
  const bundleFile = process.argv[2] || sharedPromptBundlePath(path.resolve(__dirname, '..'))
  const bundle = JSON.parse(fs.readFileSync(bundleFile, 'utf8'))
  const result = await syncSharedPrompts(bundleFile)
  assert.equal(result.added, bundle.prompts.length)
  const media = new Map()
  for (const prompt of result.prompts) {
    if (prompt.mediaUrl) media.set(prompt.mediaUrl, prompt.mediaType)
    for (const ref of prompt.referenceImages ?? []) media.set(ref.url, 'image')
  }
  window = new BrowserWindow({ show: false, webPreferences: { sandbox: true, contextIsolation: true, backgroundThrottling: false } })
  await window.loadURL('data:text/html,<html><body>Prompt media integration test</body></html>')
  let videos = 0, images = 0
  for (const [url, type] of media) {
    const response = await net.fetch(url, { headers: { Range: 'bytes=0-1023' } })
    assert.ok(response.ok, 'Imported media must be served by the desktop protocol')
    assert.ok((await response.arrayBuffer()).byteLength > 0)
    const decoded = await window.webContents.executeJavaScript(`(async () => {
      const type = ${JSON.stringify(type)}, url = ${JSON.stringify(url)};
      const element = document.createElement(type === 'video' ? 'video' : 'img');
      document.body.appendChild(element);
      try {
        await new Promise((resolve, reject) => {
          const timer = setTimeout(() => reject(new Error('Media decoding timed out')), 15000);
          element.addEventListener(type === 'video' ? 'loadeddata' : 'load', () => { clearTimeout(timer); resolve(); }, { once: true });
          element.addEventListener('error', () => { clearTimeout(timer); reject(new Error('Imported media did not decode')); }, { once: true });
          if (type === 'video') { element.muted = true; element.preload = 'auto'; }
          element.src = url;
        });
        if (type === 'video') { await element.play(); element.pause(); return element.videoWidth > 0; }
        return element.naturalWidth > 0;
      } finally { element.removeAttribute('src'); if (type === 'video') element.load(); element.remove(); }
    })()`)
    assert.equal(decoded, true)
    if (type === 'video') videos++; else images++
  }
  const repeat = await syncSharedPrompts(bundleFile)
  assert.equal(repeat.added, 0)
  assert.equal(repeat.updated, 0)
  console.log(JSON.stringify({ prompts: result.added, images, videos, repeatAdded: repeat.added }))
}).catch((error) => { console.error(error); exitCode = 1 }).finally(async () => {
  window?.destroy()
  app.exit(exitCode)
})
app.on('quit', () => {
  if (path.dirname(root) === path.resolve(os.tmpdir()) && path.basename(root).startsWith('oxlyc-prompt-media-smoke-')) {
    try { fs.rmSync(root, { recursive: true, force: true }) } catch { /* Chromium may briefly hold cache files. */ }
  }
})
