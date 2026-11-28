const fs = require('node:fs');
const path = require('node:path');
const { createRequire } = require('node:module');
const emptySeed = JSON.stringify({ schema: 'oxlyc-prompt-bundle/v2', prompts: [] }, null, 2) + '\n';

// The build host's prompt library is personal content, not a runtime dependency.
// Keep the original files and userData intact; create only an empty release seed.
function isBuildHostPromptLibrary(relative) {
  const normalized = relative.replaceAll('\\', '/').toLowerCase();
  return normalized === 'resources/prompt-library' || normalized.startsWith('resources/prompt-library/');
}
function prepareReleasePromptLibrary(stage) {
  const directory = path.join(stage, 'resources/prompt-library');
  if (fs.existsSync(directory) && fs.readdirSync(directory).length)
    throw new Error('Build-host prompt library must be excluded before preparing the release');
  fs.mkdirSync(directory, { recursive: true });
  fs.writeFileSync(path.join(directory, 'prompts.json'), emptySeed);
}
// The normal electron-builder route uses a FileSet to replace the excluded
// source directory. Only this generated file is rewritten on subsequent builds.
function prepareBuilderPromptLibrary(root) {
  const directory = path.join(root, '.generated/release-defaults/resources/prompt-library');
  fs.mkdirSync(directory, { recursive: true });
  fs.writeFileSync(path.join(directory, 'prompts.json'), emptySeed);
  return directory;
}
function assertReleasePromptLibrary(archive) {
  const builder = createRequire(require.resolve('electron-builder'));
  const asar = createRequire(builder.resolve('app-builder-lib'))('@electron/asar');
  const files = asar.listPackage(archive).map(file => file.replaceAll('\\', '/').replace(/^\//, ''));
  const prefix = 'resources/prompt-library/';
  const invalid = files.filter(file => file.toLowerCase().startsWith(prefix) && file !== prefix + 'prompts.json');
  if (invalid.length) throw new Error('Build-host prompt library leaked into release: ' + invalid.slice(0, 3).join(', '));
  const seed = JSON.parse(asar.extractFile(archive, path.join('resources', 'prompt-library', 'prompts.json')).toString('utf8'));
  if (seed.schema !== 'oxlyc-prompt-bundle/v2' || !Array.isArray(seed.prompts) || seed.prompts.length)
    throw new Error('Release prompt library must be empty');
  return { personalPrompts: 0, bundledPromptMedia: 0 };
}
module.exports = { isBuildHostPromptLibrary, prepareReleasePromptLibrary, prepareBuilderPromptLibrary, assertReleasePromptLibrary };
