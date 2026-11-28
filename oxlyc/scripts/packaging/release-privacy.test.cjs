const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { unzipSync, zipSync, strToU8 } = require('fflate');
const { finished } = require('node:stream/promises');
const { createRequire } = require('node:module');
const asar = createRequire(createRequire(require.resolve('electron-builder')).resolve('app-builder-lib'))('@electron/asar');
const { prepareReleasePromptLibrary, prepareBuilderPromptLibrary } = require('./prompt-library-distribution.cjs');
const { assertReleasePrivacy } = require('./release-privacy.cjs');
const dramaSkill = 'resources/drama-master-table/drama-master-table.zip';
const publicSkill = path.resolve(__dirname, '../..', dramaSkill);

async function createArchive(source, destination) {
  const skill = path.join(source, dramaSkill);
  fs.mkdirSync(path.dirname(skill), { recursive: true });
  if (!fs.existsSync(skill)) fs.copyFileSync(publicSkill, skill);
  // ASAR 3 resolves with its output stream before the final bytes finish writing.
  await finished(await asar.createPackage(source, destination));
}

test('rejects extra files and overwritten public examples inside the shipped drama Skill zip', async t => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'dopi-nested-skill-'));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  const stage = path.join(root, 'stage');
  const destination = path.join(stage, dramaSkill);
  fs.mkdirSync(path.dirname(destination), { recursive: true });
  prepareReleasePromptLibrary(stage);
  for (const [file, expected] of [['project_data.json', /Unexpected drama Skill example/],
    ['README.md', /Unreviewed drama Skill example content/]]) {
    const entries = unzipSync(fs.readFileSync(publicSkill));
    entries['drama-master-table/assets/example/' + file] = strToU8('unpublished draft');
    fs.writeFileSync(destination, zipSync(entries));
    const resources = path.join(root, file);
    fs.mkdirSync(resources);
    await createArchive(stage, path.join(resources, 'app.asar'));
    assert.throws(() => assertReleasePrivacy(resources), expected);
  }
});

test('audits final ASAR and external resources, and regenerates only the builder seed', async t => {
  const temporary = fs.realpathSync(os.tmpdir());
  const root = fs.mkdtempSync(path.join(temporary, 'dopi-release-privacy-'));
  t.after(() => {
    const target = fs.realpathSync(root);
    assert.equal(path.dirname(target), temporary);
    assert.ok(path.basename(target).startsWith('dopi-release-privacy-'));
    fs.rmSync(target, { recursive: true, force: true });
  });
  const stage = path.join(root, 'stage'), resources = path.join(root, 'resources');
  prepareReleasePromptLibrary(stage);
  const generated = prepareBuilderPromptLibrary(root);
  fs.writeFileSync(path.join(generated, 'prompts.json'), '{"personal":"old generated content"}');
  prepareBuilderPromptLibrary(root);
  assert.deepEqual(JSON.parse(fs.readFileSync(path.join(generated, 'prompts.json'))).prompts, []);
  fs.mkdirSync(resources);
  await createArchive(stage, path.join(resources, 'app.asar'));
  assert.equal(assertReleasePrivacy(resources).privacyIssues, 0);
  fs.mkdirSync(path.join(resources, 'node-runtime'));
  const credentials = path.join(resources, 'node-runtime/auth.json');
  fs.writeFileSync(credentials, '{"token":"local-user-setting"}');
  assert.throws(() => assertReleasePrivacy(resources), /private-data-path/);
  fs.unlinkSync(credentials);
  fs.writeFileSync(path.join(stage, 'resources/settings.json'), '{"apiKey":"local-user-setting"}');
  await createArchive(stage, path.join(resources, 'dirty.asar'));
  // Use a fresh path to avoid @electron/asar's header cache for overwritten files.
  const dirtyResources = path.join(root, 'dirty');
  fs.mkdirSync(dirtyResources);
  fs.renameSync(path.join(resources, 'dirty.asar'), path.join(dirtyResources, 'app.asar'));
  assert.throws(() => assertReleasePrivacy(dirtyResources), /credential-bearing-resource/);
});

test('normal builder configuration excludes the source library and includes only a generated empty seed', () => {
  const pkg = require('../../package.json');
  assert.ok(pkg.build.files.includes('!resources/prompt-library{,/**}'));
  assert.deepEqual(pkg.build.files.find(item => item.to === 'resources/prompt-library'), {
    from: '.generated/release-defaults/resources/prompt-library', to: 'resources/prompt-library', filter: ['prompts.json'],
  });
});

test('final release audit rejects Hermes update leftovers in both ASAR and extraResources', async t => {
  const temporary = fs.realpathSync(os.tmpdir());
  const root = fs.mkdtempSync(path.join(temporary, 'dopi-hermes-update-release-'));
  t.after(() => {
    assert.equal(path.dirname(fs.realpathSync(root)), temporary);
    assert.ok(path.basename(root).startsWith('dopi-hermes-update-release-'));
    fs.rmSync(root, { recursive: true, force: true });
  });
  const stage = path.join(root, 'stage'), resources = path.join(root, 'resources');
  prepareReleasePromptLibrary(stage);
  fs.mkdirSync(resources);
  await createArchive(stage, path.join(resources, 'app.asar'));
  const candidate = path.join(resources, '.generated/.hermes-update-release-0231/hermes-desktop');
  fs.mkdirSync(candidate, { recursive: true });
  fs.writeFileSync(path.join(candidate, 'index.html'), 'candidate UI');
  assert.throws(() => assertReleasePrivacy(resources), /\.hermes-update-release-0231/);

  const snapshot = path.join(stage, '.generated/.hermes-update-release-0230/previous');
  fs.mkdirSync(snapshot, { recursive: true });
  fs.writeFileSync(path.join(snapshot, 'index.html'), 'rollback UI');
  const dirtyResources = path.join(root, 'archive-resources');
  fs.mkdirSync(dirtyResources);
  await createArchive(stage, path.join(dirtyResources, 'app.asar'));
  assert.throws(() => assertReleasePrivacy(dirtyResources), /\.hermes-update-release-0230/);
});
