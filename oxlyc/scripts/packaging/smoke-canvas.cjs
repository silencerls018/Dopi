// Run with Electron against an unpacked canvas package. No real user profile is read.
const { app } = require('electron');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const assert = require('node:assert/strict');
const packagePath = path.resolve(process.argv[2]);
const sandbox = fs.mkdtempSync(path.join(os.tmpdir(), 'oxlyc-canvas-smoke-'));
app.setPath('appData', sandbox);
app.setPath('userData', path.join(sandbox, 'profile'));
app.setPath('documents', sandbox);
app.setAppPath(packagePath);
let finished = false;
function finish(error, result) {
  if (finished) return;
  finished = true;
  console.log(JSON.stringify(error ? { passed: false, error: error.message } : { passed: true, ...result }));
  app.exit(error ? 1 : 0);
}
setTimeout(() => finish(new Error('Packaged renderer startup timed out')), 45000);
app.on('browser-window-created', (_event, window) => {
  window.show = () => {};
  window.maximize = () => {};
  window.webContents.on('preload-error', (_e, _p, error) => finish(error));
  window.webContents.on('render-process-gone', (_e, details) => finish(new Error(details.reason)));
  window.webContents.once('did-finish-load', async () => {
    try {
      const repository = require(path.join(packagePath, 'dist-electron/projects/repository.js'));
      const catalog = require(path.join(packagePath, 'dist-electron/catalog/catalogStore.js'));
      assert.equal(repository.listProjects().length, 0);
      assert.equal(Object.values(catalog.readCatalog().apiKeysByVendor || {}).filter(Boolean).length, 0);
      const project = repository.createProject({ name: 'Canvas package smoke test', payload: { nodes: [], edges: [] } });
      assert.equal(repository.readProject(project.id).name, 'Canvas package smoke test');
      let ui;
      for (let attempt = 0; attempt < 20; attempt++) {
        ui = await window.webContents.executeJavaScript('({ bridge: !!window.oxlycDesktop, mounted: !!document.querySelector("#root")?.children.length, textLength: document.body.innerText.length })');
        if (ui.bridge && ui.mounted && ui.textLength > 10) break;
        await new Promise(resolve => setTimeout(resolve, 500));
      }
      assert.ok(ui.bridge && ui.mounted && ui.textLength > 10, 'Renderer did not mount');
      assert.ok(app.getPath('userData').startsWith(sandbox));
      finish(null, { rendererMounted: true, desktopBridge: true, freshProfileHasNoApiKeysOrProjects: true, projectCreateRead: true });
    } catch (error) { finish(error); }
  });
});
require(path.join(packagePath, 'canvas-launch.cjs'));
