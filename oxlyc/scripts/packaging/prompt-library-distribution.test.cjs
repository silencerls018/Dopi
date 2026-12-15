const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { finished } = require('node:stream/promises');
const { createRequire } = require('node:module');
const policy = require('./prompt-library-distribution.cjs');
const asar = createRequire(createRequire(require.resolve('electron-builder')).resolve('app-builder-lib'))('@electron/asar');

test('V8 excludes build-host prompts and media without changing originals or role packages', async t => {
  const parent = fs.realpathSync(os.tmpdir());
  const directory = fs.mkdtempSync(path.join(parent, 'dopi-prompt-distribution-'));
  t.after(() => {
    const resolved = fs.realpathSync(directory);
    assert.equal(path.dirname(resolved), parent);
    assert.ok(path.basename(resolved).startsWith('dopi-prompt-distribution-'));
    fs.rmSync(resolved, { recursive: true, force: true });
  });
  const source = path.join(directory, 'source'), stage = path.join(directory, 'stage');
  for (const [file, content] of Object.entries({
    'resources/prompt-library/prompts.json': '{"personal":"fixture"}',
    'resources/prompt-library/media/test.mp4': 'private fixture media',
    'resources/prompt-library/sync-target.json': '{"remote":"https://fixture.invalid/private"}',
    'resources/film-crew-profiles-v2/profiles/director/SKILL.md': 'preserve role fixture',
  })) {
    fs.mkdirSync(path.dirname(path.join(source, file)), { recursive: true });
    fs.writeFileSync(path.join(source, file), content);
  }
  fs.cpSync(path.join(source, 'resources'), path.join(stage, 'resources'), {
    recursive: true, filter: file => !policy.isBuildHostPromptLibrary(path.relative(source, file)),
  });
  policy.prepareReleasePromptLibrary(stage);
  assert.equal(fs.readFileSync(path.join(source, 'resources/prompt-library/media/test.mp4'), 'utf8'), 'private fixture media');
  assert.equal(fs.readFileSync(path.join(source, 'resources/prompt-library/prompts.json'), 'utf8'), '{"personal":"fixture"}');
  assert.equal(fs.readFileSync(path.join(stage, 'resources/film-crew-profiles-v2/profiles/director/SKILL.md'), 'utf8'), 'preserve role fixture');
  const archive = path.join(directory, 'clean.asar');
  await finished(await asar.createPackage(stage, archive));
  assert.deepEqual(policy.assertReleasePromptLibrary(archive), { personalPrompts: 0, bundledPromptMedia: 0 });
  // Fail if any later packaging step reintroduces the original content.
  const seed = path.join(stage, 'resources/prompt-library/prompts.json');
  const empty = fs.readFileSync(seed);
  fs.writeFileSync(seed, '{"schema":"oxlyc-prompt-bundle/v2","prompts":[{}]}');
  const nonempty = path.join(directory, 'nonempty.asar');
  await finished(await asar.createPackage(stage, nonempty));
  assert.throws(() => policy.assertReleasePromptLibrary(nonempty), /must be empty/);
  fs.writeFileSync(seed, empty);
  fs.mkdirSync(path.join(stage, 'resources/prompt-library/media'));
  fs.writeFileSync(path.join(stage, 'resources/prompt-library/media/test.mp4'), 'leaked fixture');
  const leaked = path.join(directory, 'leaked.asar');
  await finished(await asar.createPackage(stage, leaked));
  assert.throws(() => policy.assertReleasePromptLibrary(leaked), /leaked/);
  assert.throws(() => policy.prepareReleasePromptLibrary(stage), /must be excluded/);
});
