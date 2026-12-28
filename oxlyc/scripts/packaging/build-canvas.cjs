const fs = require('node:fs');
const path = require('node:path');
const { spawnSync } = require('node:child_process');
const { createRequire } = require('node:module');
const root = path.resolve(__dirname, '../..');
const fromRoot = createRequire(path.join(root, 'package.json'));
const pkg = fromRoot('./package.json');
const stamp = new Date().toISOString().replace(/[:.]/g, '-');
const stage = path.join(root, '.generated', `canvas-package-${stamp}`);
const output = path.join(root, 'release', `canvas-${stamp}`);
const env = { ...process.env, OXLYC_BUILD_EDITION: 'canvas', CSC_IDENTITY_AUTO_DISCOVERY: 'false' };
for (const key of Object.keys(env)) if (key.startsWith('VITE_')) delete env[key];

function run(script, args) {
  const result = spawnSync(process.execPath, [script, ...args], { cwd: root, env, stdio: 'inherit', windowsHide: true });
  if (result.status !== 0) throw new Error(`Build failed: ${path.basename(script)} (${result.status})`);
}
function copy(relative, target = relative, filter) {
  const source = path.join(root, relative);
  if (!fs.existsSync(source)) throw new Error(`Missing required packaged resource: ${relative}`);
  // Use Node's JS walker even for unfiltered directories on non-ASCII Windows paths.
  fs.cpSync(source, path.join(stage, target), { recursive: true, filter: filter ?? (() => true) });
}
function walk(dir) {
  return fs.readdirSync(dir, { withFileTypes: true }).flatMap(e => {
    const file = path.join(dir, e.name);
    return e.isDirectory() ? walk(file) : [file];
  });
}

async function main() {
  fs.mkdirSync(stage, { recursive: true });
  run(path.join(root, 'scripts/write-prompt-sync-target.mjs'), []);
  run(path.join(root, 'scripts/build-tailwind.mjs'), ['--minify']);
  run(path.join(path.dirname(fromRoot.resolve('vite/package.json')), 'bin/vite.js'), ['build', '--mode', 'production', '--outDir', path.join(stage, 'dist')]);
  run(fromRoot.resolve('typescript/bin/tsc'), ['-p', 'electron/tsconfig.json', '--sourceMap', 'false', '--outDir', path.join(stage, 'dist-electron')]);
  const { bundlePreload } = await import('../build-electron.mjs');
  await bundlePreload(root, path.join(stage, 'dist-electron'));
  const esbuild = createRequire(fromRoot.resolve('vite/package.json'))('esbuild');
  for (const file of walk(path.join(stage, 'dist-electron'))) {
    if (file.endsWith('.js')) {
      const result = await esbuild.transform(fs.readFileSync(file, 'utf8'), {
        loader: 'js', minify: true, legalComments: 'none', sourcemap: false, target: 'node22', format: 'cjs',
      });
      fs.writeFileSync(file, result.code);
    }
  }
  // Explicit allowlist: never copy the repository, root catalog, runtime homes,
  // local configs, project databases, original uploads, logs, backups or .env files.
  copy('build/icon.ico');
  copy('build/icon.png');
  require('./prompt-library-distribution.cjs').prepareReleasePromptLibrary(stage);
  const { CANVAS_CREATIVE_SKILLS } = require(path.join(stage, 'dist-electron/shared/canvasCreativeSkills.js'));
  for (const { name } of CANVAS_CREATIVE_SKILLS) copy(`resources/canvas-creative-skills/${name}/SKILL.md`);
  copy('resources/writing-skills/cinematic-director');
  copy('resources/drama-master-table/drama-master-table.zip');
  copy('resources/film-crew-profiles-v2/profiles');
  copy('resources/film-crew-profiles-v2/role-workflow-learning');
  copy('resources/standalone-storyboard');
  copy('resources/hermes-plugins');
  // Bundled renderer dependencies lose separate package folders after Vite.
  // Carry their original third-party notices independently of our own license.
  const notices = [];
  const packageStore = path.join(root, 'node_modules/.pnpm');
  for (const entry of fs.readdirSync(packageStore, { withFileTypes: true })) {
    if (!entry.isDirectory()) continue;
    const modules = path.join(packageStore, entry.name, 'node_modules');
    if (!fs.existsSync(modules)) continue;
    const candidates = fs.readdirSync(modules, { withFileTypes: true }).filter(e => e.isDirectory()).flatMap(e => {
      const dir = path.join(modules, e.name);
      return e.name.startsWith('@') ? fs.readdirSync(dir, { withFileTypes: true }).filter(x => x.isDirectory()).map(x => path.join(dir, x.name)) : [dir];
    });
    for (const dir of candidates) {
      const manifest = path.join(dir, 'package.json');
      if (!fs.existsSync(manifest)) continue;
      const info = JSON.parse(fs.readFileSync(manifest, 'utf8'));
      for (const name of fs.readdirSync(dir)) {
        const file = path.join(dir, name);
        if (/^(license|licence|notice|copying|ofl)([.-]|$)/i.test(name) && fs.statSync(file).isFile()) {
          notices.push(`${info.name} ${info.version} — ${name}\n${fs.readFileSync(file, 'utf8')}`);
        }
      }
    }
  }
  fs.writeFileSync(path.join(stage, 'resources/THIRD-PARTY-NOTICES.txt'), notices.join('\n\n--------------------\n\n'));
  const launcher = fs.readFileSync(path.join(__dirname, 'canvas-launch.cjs'), 'utf8');
  fs.writeFileSync(path.join(stage, 'canvas-launch.cjs'), (await esbuild.transform(launcher, { minify: true, legalComments: 'none', format: 'cjs' })).code);
  await require('../runtime/prepare-node-runtime.cjs').prepare();
  const { copyRuntimeDependencies, stageCanvasAgentRuntime } = require('./canvas-runtime-deps.cjs');
  const runtime = stageCanvasAgentRuntime(root, stage);
  const dependencies = await copyRuntimeDependencies(root, stage);
  fs.writeFileSync(path.join(stage, 'package.json'), JSON.stringify({
    name: 'oxlyc-canvas', productName: 'Dopi Canvas', version: pkg.version,
    description: 'Standalone node canvas', author: 'Dopi', license: 'UNLICENSED',
    main: 'canvas-launch.cjs', dependencies,
  }, null, 2));
  fromRoot('./scripts/depth/check-bundled-tool.cjs').validateBundle(path.join(root, 'resources/depth-video-tool/v1'));
  fs.mkdirSync(output, { recursive: true });
  const { build, Platform, Arch } = fromRoot('electron-builder');
  // Apply the desktop release's target-specific filters to this separate Windows build.
  const runtimeFilters = pkg.build.files.filter(pattern =>
    typeof pattern === 'string' && pattern.startsWith('!') &&
    (pattern.includes('/node-pty/') || pattern.includes('/oxlyc-project-board/')));
  const artifacts = await build({
    projectDir: stage, publish: 'never', targets: Platform.WINDOWS.createTarget(['nsis'], Arch.x64),
    config: {
      extends: null, appId: 'com.oxlyc.canvas', productName: 'Dopi Canvas',
      directories: { app: stage, output, buildResources: path.join(root, 'build') },
      electronVersion: fromRoot('electron/package.json').version,
      electronDist: path.dirname(fromRoot('electron')),
      npmRebuild: false, asar: true, compression: 'normal', forceCodeSigning: false,
      beforePack: context => {
        require('./platform-binaries.cjs').configurePtyTarget(context);
        require('./agent-runtime.cjs').configureAgentSdkFilters(context);
      },
      afterPack: context => {
        const resources = path.join(context.appOutDir, 'resources');
        const modules = path.join(resources, 'app.asar.unpacked/node_modules');
        const { auditPackagedMedia, auditPackagedPty } = require('./audit-packaged-media.cjs');
        const { target } = auditPackagedMedia(modules, context.electronPlatformName, context.arch);
        auditPackagedPty(modules, target);
        require('./verify-release.cjs').verifyWritingSkillSeed(path.join(resources, 'app.asar'));
        require('./agent-runtime.cjs').verifyAgentRuntime(path.join(resources, 'app.asar'));
        require('./windows-runtime.cjs').verifyWindowsRuntimeChecks(stage, resources);
        require('./release-privacy.cjs').assertReleasePrivacy(resources);
      },
      files: ['dist/**', 'dist-electron/**', 'canvas-launch.cjs', 'resources/**', 'build/icon.*', 'package.json',
        '!**/*.map', '!**/*.ts', '!**/*.tsx', '!**/*.test.*', '!**/.env*', '!**/__pycache__/**', ...runtimeFilters, runtime.files],
      asarUnpack: runtime.asarUnpack,
      extraResources: [
        runtime.node,
        { from: path.join(root, 'resources/depth-video-tool/v1'), to: 'depth-video-tool/v1', filter: ['**/*'] },
        { from: path.join(root, '.generated/hermes-desktop'), to: 'hermes-desktop', filter: ['index.html', 'oxlyc-build.json', 'oxlyc-boot-theme.js', 'apple-touch-icon.png', 'assets/**', 'emojibase/**', 'webapp/**', '!**/*.map'] },
      ],
      win: { icon: path.join(root, 'build/icon.ico'), target: [{ target: 'nsis', arch: ['x64'] }] },
      nsis: { oneClick: false, perMachine: false, allowToChangeInstallationDirectory: true,
        createDesktopShortcut: true, shortcutName: 'Dopi Canvas', runAfterFinish: false,
        installerIcon: path.join(root, 'build/icon.ico'), uninstallerIcon: path.join(root, 'build/icon.ico') },
      publish: null, artifactName: 'Dopi-Canvas-${version}-win-x64-Setup.${ext}',
    },
  });
  console.log(JSON.stringify({ stage, output, artifacts }));
}
main().catch(error => { console.error(error); process.exitCode = 1; });
