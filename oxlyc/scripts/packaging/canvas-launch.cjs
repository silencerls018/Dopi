const { app } = require('electron');
const path = require('node:path');

// A separate identity must be established BEFORE importing any application module.
// Ignore inherited developer/profile overrides instead of opening the full edition's data.
for (const key of Object.keys(process.env)) {
  if (key.startsWith('OXLYC_') || key.startsWith('VITE_') || key === 'HERMES_HOME') delete process.env[key];
}
app.setName('oxlyc-canvas');
const dataRoot = path.join(app.getPath('appData'), 'oxlyc-canvas');
app.setPath('userData', dataRoot);
process.env.OXLYC_CANVAS_EDITION = '1';
process.env.OXLYC_SETTINGS_DIR = dataRoot;
process.env.HERMES_HOME = path.join(dataRoot, 'hermes');
process.chdir(path.dirname(app.getPath('exe')));
require('./dist-electron/main.js');
