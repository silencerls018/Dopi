const fs = require('node:fs');
const path = require('node:path');
const { createRequire } = require('node:module');
const fromBuilder = createRequire(require.resolve('electron-builder'));
const asar = createRequire(fromBuilder.resolve('app-builder-lib'))('@electron/asar');

const writingSkill = 'resources/writing-skills/cinematic-director';
const retiredPlugin = 'resources/hermes-plugins/oxlyc-project-board/';
const retirementEntry = retiredPlugin + '__init__.py';

// ArchiveArt resolves these stills through Vite. Require one unmodified,
// referenced release asset for every source image excluded from resources/.
function verifyArchiveArt(archive, files) {
  const pending = new Set();
  for (const id of [1, 2, 3, 5, 6, 7, 8]) {
    const source = `resources/onboarding-demo/shot-${id}.jpg`;
    const assets = files.filter(file => file.startsWith(`dist/assets/shot-${id}-`) && file.endsWith('.jpg'));
    if (files.includes(source) || assets.length !== 1) throw new Error('Missing or duplicate archive artwork: ' + source);
    const entry = path.normalize(assets[0]);
    if (asar.statFile(archive, entry, false).link ||
      !asar.extractFile(archive, entry).equals(fs.readFileSync(path.resolve(__dirname, '../..', source)))) {
      throw new Error('Archive artwork differs from its source: ' + source);
    }
    pending.add(path.basename(entry));
  }
  for (const file of files) {
    if (!file.startsWith('dist/assets/') || !file.endsWith('.js')) continue;
    const js = asar.extractFile(archive, path.normalize(file));
    for (const name of pending) if (js.includes(name)) pending.delete(name);
    if (!pending.size) return;
  }
  throw new Error('Unreferenced archive artwork: ' + [...pending].join(', '));
}

/** Only the public default and the manuals linked by its checked-in entry point belong in the installer. */
function verifyWritingSkillSeed(archive, files = asar.listPackage(archive).map(file => file.replaceAll('\\', '/').replace(/^\//, ''))) {
  const source = path.resolve(__dirname, '../..', writingSkill);
  const entry = fs.readFileSync(path.join(source, 'SKILL.md'), 'utf8');
  const references = [...entry.matchAll(/\]\(((?:docs|modules|templates)\/[\w-]+\.md)\)/g)].map(match => match[1]);
  const expected = new Set(['SKILL.md', ...references].map(file => writingSkill + '/' + file));
  for (const file of files.filter(file => file.startsWith('resources/writing-skills/'))) {
    const entryPath = path.normalize(file);
    const info = asar.statFile(archive, entryPath, false);
    if (info.files) continue;
    if (!expected.delete(file)) throw new Error('Unexpected release writing Skill file: ' + file);
    if (info.link || !asar.extractFile(archive, entryPath).equals(fs.readFileSync(path.join(source, file.slice(writingSkill.length + 1))))) {
      throw new Error('Release writing Skill differs from its checked-in source: ' + file);
    }
  }
  if (expected.size) throw new Error('Release is missing writing Skill files: ' + [...expected].join(', '));
}

/** Inspect the actual archive, so stale dist output cannot bypass source cleanup. */
function verifyReleaseArchive(archive, projectRoot) {
  const sourceRoot = path.resolve(projectRoot);
  const files = asar.listPackage(archive).map(file => file.replaceAll('\\', '/').replace(/^\//, ''));
  const invalid = files.filter(file => file.startsWith('public/') || file.endsWith('.map')
    || (file.startsWith(retiredPlugin) && file !== retirementEntry)
    || /(?:^|\/)node_modules\/node-pty\/third_party\/conpty\/.*\/(?:conpty\.dll|OpenConsole\.exe)$/.test(file)
    || file.startsWith('dist/prompt-media/expressions/')
    || /^dist-electron\/.*(?:\/fixtures\/|\/testSupport\/|Fixtures\.js$|\.(?:test|spec)\.js$)/.test(file)
    || file.startsWith('dist-electron/testSupport/') || file.startsWith('dist-electron/fixtures/')
    || /(?:^|\/)(?:@tencent-ai\/(?:agent-sdk\/cli|codebuddy-code)|@minimax-ai\/code|@openai\/codex(?:-(?:win32|linux|darwin)-(?:x64|arm64))?)(?:\/|$)/.test(file));
  const stale = files.filter(file => file.startsWith('dist-electron/') && file.endsWith('.js')
    && !fs.existsSync(path.join(sourceRoot, 'electron', file.slice('dist-electron/'.length).replace(/\.js$/, '.ts'))));
  if (invalid.length || stale.length) {
    const rejected = [...new Set([...invalid, ...stale])];
    throw new Error(`Release contains excluded or stale files (${rejected.length}): ${rejected.slice(0, 20).join(', ')}`);
  }
  verifyWritingSkillSeed(archive, files);
  verifyArchiveArt(archive, files);
  // Older profiles receive the no-op entry point. The rest of the former
  // workflow (including developer-specific runtime paths) stays out of ASAR.
  const entry = path.normalize(retirementEntry);
  if (!files.includes(retirementEntry) || asar.statFile(archive, entry, false).link ||
    !asar.extractFile(archive, entry).equals(fs.readFileSync(path.resolve(__dirname, '../..', retirementEntry)))) {
    throw new Error('Missing or changed retirement entry: ' + retirementEntry);
  }
  return { archiveFiles: files.length, staleFiles: 0, excludedFiles: 0 };
}

module.exports = { verifyReleaseArchive, verifyWritingSkillSeed };
