// This helper and its manifest must be inside the integrity-checked app.asar.
// A manifest next to an external executable is not an authority.
const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');

const fail = () => { throw new Error('DOPI_RUNTIME_INTEGRITY_FAILED'); };
const relativePath = value => typeof value === 'string' && value.length > 0
  && !value.includes('\\') && !value.includes(':')
  && value.split('/').every(part => part && part !== '.' && part !== '..');

function loadManifest(appPath) {
  const manifest = JSON.parse(fs.readFileSync(path.join(appPath, 'resources/runtime-integrity.json'), 'utf8'));
  if (manifest.schema !== 'dopi-runtime-integrity/v1' || !Array.isArray(manifest.roots)
      || !Array.isArray(manifest.required) || !manifest.files || typeof manifest.files !== 'object') fail();
  if (!manifest.roots.length || manifest.roots.some(root => !relativePath(root) || root.includes('/'))
      || manifest.required.some(file => !relativePath(file) || !Object.hasOwn(manifest.files, file))
      || Object.entries(manifest.files).some(([file, hash]) => !relativePath(file)
        || !manifest.roots.includes(file.split('/')[0]) || !/^[0-9a-f]{64}$/.test(hash))) fail();
  return manifest;
}

function digest(file) {
  const hash = crypto.createHash('sha256'), buffer = Buffer.allocUnsafe(1024 * 1024);
  const descriptor = fs.openSync(file, 'r');
  try {
    let count;
    while ((count = fs.readSync(descriptor, buffer, 0, buffer.length, null)) > 0) hash.update(buffer.subarray(0, count));
    return hash.digest('hex');
  } finally { fs.closeSync(descriptor); }
}

function inspectFile(resourcesPath, relative, manifest) {
  if (!relativePath(relative) || !Object.hasOwn(manifest.files, relative)) fail();
  let file = path.resolve(resourcesPath);
  const parts = relative.split('/');
  for (let index = 0; index < parts.length; index++) {
    file = path.join(file, parts[index]);
    const info = fs.lstatSync(file);
    if (info.isSymbolicLink() || (index < parts.length - 1 ? !info.isDirectory() : !info.isFile())) fail();
  }
  if (digest(file) !== manifest.files[relative]) fail();
  return fs.statSync(file).size;
}

function verifyRuntimeFile(appPath, resourcesPath, relative) {
  return inspectFile(resourcesPath, relative, loadManifest(appPath));
}

function verifyRuntimeIntegrity(appPath, resourcesPath) {
  const manifest = loadManifest(appPath), seen = new Set();
  let bytes = 0;
  function walk(relative) {
    const file = path.join(resourcesPath, ...relative.split('/'));
    const info = fs.lstatSync(file);
    if (info.isSymbolicLink()) fail();
    if (info.isDirectory()) {
      for (const name of fs.readdirSync(file)) walk(`${relative}/${name}`);
    } else if (info.isFile()) {
      bytes += inspectFile(resourcesPath, relative, manifest);
      seen.add(relative);
    } else fail();
  }
  for (const root of manifest.roots) walk(root);
  if (manifest.required.some(file => !seen.has(file))) fail();
  return { files: seen.size, bytes };
}

module.exports = { verifyRuntimeIntegrity, verifyRuntimeFile };
