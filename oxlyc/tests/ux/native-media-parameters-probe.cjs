// Read installed capabilities only; never starts a model turn or generation.
const fs = require('node:fs'), path = require('node:path'), os = require('node:os');
const { app } = require('electron');
const root = path.resolve(__dirname, '../..'), temp = fs.mkdtempSync(path.join(os.tmpdir(), 'oxlyc-native-params-probe-'));
process.env.OXLYC_SETTINGS_DIR = path.join(temp, 'settings');
app.setPath('userData', path.join(temp, 'userData'));
app.whenReady().then(async () => {
  const { getNativeMediaStatus } = require(path.join(root, 'dist-electron/ai/nativeMedia/service.js'));
  const results = [];
  for (const provider of ['qoder', 'workbuddy', 'codex', 'antigravity']) {
    const status = await getNativeMediaStatus(provider, true);
    const image = status.capabilities.find(cap => cap.kind === 'image');
    results.push({ provider, version: status.version, available: image.available, models: image.models });
    console.log(JSON.stringify({ provider, version: status.version, available: image.available,
      models: image.models.map(model => ({ id: model.id, source: model.parameterSource, parameters: Object.fromEntries(Object.entries(model.parameters || {}).map(([mode, controls]) => [mode, controls.map(control => control.nativeKey)])) })) }));
  }
  const output = path.join(root, '.artifacts/native-media/parameters'); fs.mkdirSync(output, { recursive: true });
  fs.writeFileSync(path.join(output, 'installed-inventory.json'), JSON.stringify(results, null, 2));
  app.exit(results.every(result => result.models[0]?.parameterSource) ? 0 : 1);
}).catch(error => { console.error(error); app.exit(1); });
