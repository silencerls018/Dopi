import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createRequire } from 'node:module';
import { afterEach, beforeEach, expect, it } from 'vitest';

const require = createRequire(import.meta.url);
const { verifyReleaseArchive } = require('./verify-release.cjs');
const fromBuilder = createRequire(require.resolve('electron-builder'));
const asar = createRequire(fromBuilder.resolve('app-builder-lib'))('@electron/asar');
let root;
beforeEach(() => { root = fs.mkdtempSync(path.join(os.tmpdir(), 'oxlyc-release-content-')); });
afterEach(() => fs.rmSync(root, { recursive: true, force: true }));

async function archive(files, { omitSeedFile } = {}) {
  const fixture = fs.mkdtempSync(path.join(root, 'archive-'));
  const input = path.join(fixture, 'input');
  const seed = 'resources/writing-skills/cinematic-director';
  fs.cpSync(new URL('../../' + seed + '/', import.meta.url), path.join(input, seed), {
    recursive: true, filter: source => !omitSeedFile || path.basename(source) !== omitSeedFile,
  });
  const dramaSkill = 'resources/drama-master-table/drama-master-table.zip';
  fs.mkdirSync(path.dirname(path.join(input, dramaSkill)), { recursive: true });
  fs.copyFileSync(new URL('../../' + dramaSkill, import.meta.url), path.join(input, dramaSkill));
  for (const file of files) {
    const destination = path.join(input, file);
    fs.mkdirSync(path.dirname(destination), { recursive: true });
    fs.writeFileSync(destination, 'fixture');
  }
  require('./prompt-library-distribution.cjs').prepareReleasePromptLibrary(input);
  const output = path.join(fixture, 'app.asar');
  await asar.createPackage(input, output);
  return output;
}

it('rejects compiled test fixtures, sourcemaps and the duplicate public tree in the actual asar', async () => {
  const output = await archive(['dist-electron/crew/planFixtures.js', 'dist-electron/testSupport/fake.js',
    'dist-electron/catalog/fixtures/demo.json', 'node_modules/example/index.js.map', 'public/icon.png']);
  expect(() => verifyReleaseArchive(output, root)).toThrow('Release contains excluded or stale files');
});

it('rejects old JavaScript after its source has been deleted', async () => {
  const output = await archive(['dist-electron/main.js', 'dist-electron/deleted.js']);
  fs.mkdirSync(path.join(root, 'electron'));
  fs.writeFileSync(path.join(root, 'electron/main.ts'), 'export {};');
  expect(() => verifyReleaseArchive(output, root)).toThrow('dist-electron/deleted.js');
});

it('rejects retired expression portraits left in an old renderer build', async () => {
  const output = await archive(['dist/index.html', 'dist/prompt-media/expressions/builtin-expr-joy-1.webp']);
  expect(() => verifyReleaseArchive(output, root)).toThrow('dist/prompt-media/expressions/');
});

it.each(['@tencent-ai/agent-sdk/cli', '@tencent-ai/codebuddy-code', '@openai/codex', '@openai/codex-win32-x64', '@minimax-ai/code'])(
  'excludes the on-demand canvas client %s even when a dependency collector adds it', async name => {
    const output = await archive([`node_modules/${name}/bin/client`]);
    expect(() => verifyReleaseArchive(output, root)).toThrow(name);
  });

it('accepts current application output and the separately bundled official gateway', async () => {
  const output = await archive(['dist-electron/main.js', 'dist-electron/ai/hermes/officialGateway.cjs', 'dist/index.html']);
  fs.mkdirSync(path.join(root, 'electron'));
  fs.writeFileSync(path.join(root, 'electron/main.ts'), 'export {};');
  expect(verifyReleaseArchive(output, root)).toMatchObject({ staleFiles: 0, excludedFiles: 0 });
});

it('requires the complete editable writing Skill seed in the actual ASAR and excludes other writing packages', async () => {
  const missing = await archive([], { omitSeedFile: 'workflow.md' });
  expect(() => verifyReleaseArchive(missing, root)).toThrow('docs/workflow.md');
  const extra = await archive(['resources/writing-skills/personal.skill']);
  expect(() => verifyReleaseArchive(extra, root)).toThrow('Unexpected release writing Skill file');
});

it('audits a source-free distribution stage against its explicit source checkout', async () => {
  const output = await archive(['dist-electron/main.js']);
  const source = path.join(root, 'source');
  fs.mkdirSync(path.join(source, 'electron'), { recursive: true });
  fs.writeFileSync(path.join(source, 'electron/main.ts'), 'export {};');
  const appOutDir = path.join(root, 'packaged');
  fs.mkdirSync(path.join(appOutDir, 'resources'), { recursive: true });
  fs.copyFileSync(output, path.join(appOutDir, 'resources/app.asar'));
  const context = { appOutDir, electronPlatformName: 'win32', arch: 1, packager: { projectDir: path.join(root, 'stage') } };
  const { default: afterPack } = require('../after-pack-mac.cjs');
  await expect(afterPack(context)).rejects.toThrow('stale files');
  await expect(afterPack(context, { sourceRoot: path.join(source, 'nested', '..') })).resolves.toBeUndefined();
});

it('keeps exclusions effective after electron-builder normalizes mixed string and file-set configuration', () => {
  const { doMergeConfigs } = fromBuilder('app-builder-lib/out/util/config/config.js');
  const { FileMatcher } = fromBuilder('app-builder-lib/out/fileMatcher.js');
  const manifest = JSON.parse(fs.readFileSync(new URL('../../package.json', import.meta.url), 'utf8'));
  const config = doMergeConfigs([manifest.build]);
  const defaultSet = config.files.find(set => set.from === undefined && set.to === undefined);
  const filter = new FileMatcher(root, path.join(root, 'destination'), value => value, defaultSet.filter).createFilter();
  for (const [file, included] of [
    ['resources/prompt-library/prompts.json', false], ['resources/prompt-library/media/private.png', false],
    ['resources/prompt-library/sync-target.json', false], ['resources/film-crew-profiles-v2/profiles/director/SKILL.md', true],
    ['resources/writing-skills/cinematic-director/SKILL.md', true],
    ['resources/writing-skills/cinematic-director/modules/visual_hook.md', true],
    ['dist-electron/main.js', true], ['dist/index.html', true],
    ['dist-electron/main.js.map', false], ['dist-electron/testSupport/fake.js', false],
    ['dist-electron/crew/demoFixtures.js', false], ['public/icon.png', false], ['public/license-gate.html', false],
    ['.generated/.hermes-update-release-0230/hermes-desktop/index.html', false],
    ['resources/.hermes-update-release-0231/previous/index.html', false],
  ]) {
    const target = path.join(root, file);
    fs.mkdirSync(path.dirname(target), { recursive: true });
    fs.writeFileSync(target, 'fixture');
    expect(filter(target, fs.statSync(target)), file).toBe(included);
  }
});
