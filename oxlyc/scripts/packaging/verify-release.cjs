const fs = require('node:fs');
const path = require('node:path');
const { createRequire } = require('node:module');
const fromBuilder = createRequire(require.resolve('electron-builder'));
const asar = createRequire(fromBuilder.resolve('app-builder-lib'))('@electron/asar');

const writingSkill = 'resources/writing-skills/cinematic-director';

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
  return { archiveFiles: files.length, staleFiles: 0, excludedFiles: 0 };
}

module.exports = { verifyReleaseArchive, verifyWritingSkillSeed };
