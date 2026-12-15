import { cpSync, existsSync, mkdirSync, readdirSync, readFileSync, statSync, utimesSync, writeFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { spawnSync } from 'node:child_process';
import { profileEditorEmbedSource, capabilitiesEntry, modelPickerEntry, modelPickerEmbedSource, canonicalGroupEmbedPlan, desktopAssetsExist, buildHermesDesktopOutput, selectedHermesDesktopSource, candidateHermesDesktopSource, embeddedDesktopBootPlan, desktopSourceParser } from './hermes-desktop-build.mjs';
import { selectedRuntime } from './hermes-runtime-setup.mjs';
import { hermesDesktopBuildTools } from './hermes-build-npm.mjs';
import { desktopDependencyPath } from './hermes-desktop-toolchain.mjs';
import { skillsHubEmbedPlan } from './hermes-skills-embed.mjs';

const scriptDir = dirname(fileURLToPath(import.meta.url));
const appRoot = resolve(scriptDir, '..');
const requestIndex = process.argv.indexOf('--candidate-request');
const selection = requestIndex < 0 ? selectedHermesDesktopSource(appRoot)
  : candidateHermesDesktopSource(appRoot, process.argv[requestIndex + 1]);
const { manifest, manifestPath, sourceRoot: hermesRoot } = selection;
const desktopRoot = resolve(hermesRoot, 'apps/desktop');
const overlayRoot = resolve(appRoot, 'hermes-embed');
const outputRoot = selection.outputRoot || resolve(appRoot, '.generated/hermes-desktop');
const distIndex = resolve(outputRoot, 'index.html');
const buildStamp = resolve(outputRoot, 'oxlyc-build.json');
const dependencyReady = resolve(hermesRoot, 'node_modules/.oxlyc-renderer-dependencies-ready');

function reportStep(step) {
  if (selection.outputRoot) console.log('[dopi:hermes] ' + step);
}

function run(command, args, options = {}) {
  const result = spawnSync(command, args, { cwd: appRoot, stdio: 'inherit', ...options });
  if (result.error) throw result.error;
  if (result.status !== 0) throw new Error('Hermes Desktop build step failed (exit ' + (result.status ?? 'unknown') + ')');
}

if (!existsSync(resolve(desktopRoot, 'package.json'))) {
  const managedPython = selection.python || selectedRuntime(resolve(appRoot, '..')).python;
  const python = existsSync(managedPython) ? managedPython : process.platform === 'win32' ? 'python' : 'python3';
  console.log('Preparing pinned Hermes Desktop ' + manifest.version + ' (' + manifest.sha.slice(0, 12) + '); the Agent runtime is unchanged.');
  const sourceArgs = [resolve(scriptDir, 'fetch-hermes-source.py'), manifest.sha, hermesRoot];
  if (requestIndex >= 0) sourceArgs.push('--update');
  run(python, sourceArgs, { env: { ...process.env, PYTHONUTF8: '1', PYTHONIOENCODING: 'utf-8' } });
}

function latestMtime(target) {
  if (!existsSync(target)) return 0;
  const stat = statSync(target);
  if (!stat.isDirectory()) return stat.mtimeMs;
  let latest = stat.mtimeMs;
  for (const entry of readdirSync(target, { withFileTypes: true })) {
    if (entry.name === 'dist' || entry.name === 'node_modules' || entry.isSymbolicLink()) continue;
    latest = Math.max(latest, latestMtime(resolve(target, entry.name)));
  }
  return latest;
}

function writeIfChanged(target, content) {
  if (existsSync(target) && readFileSync(target, 'utf8') === content) return;
  mkdirSync(dirname(target), { recursive: true });
  writeFileSync(target, content, 'utf8');
}

// Validate all supported Skills layouts before making changes to the source
// cache. Missing legacy files are expected only when the native catalog exists.
const skillsPlan = skillsHubEmbedPlan(desktopRoot);
console.log('Official Hermes Skills layout: ' + skillsPlan.layout);
reportStep('dependencies');

// Structural compatibility checks use the compiler pinned by this candidate.
// Dependency preparation only touches the isolated renderer cache.
const buildTools = hermesDesktopBuildTools(resolve(appRoot, '../.runtime'), hermesRoot,
  { python: selection.python || selectedRuntime(resolve(appRoot, '..')).python });
console.log('Hermes Desktop build Node: ' + buildTools.command);
if (buildTools.manager === 'pnpm') {
  run(buildTools.command, [resolve(scriptDir, 'hermes-desktop-toolchain.mjs'), 'prepare-deps', hermesRoot],
    { cwd: hermesRoot, env: buildTools.env, windowsHide: true });
} else if (!existsSync(resolve(hermesRoot, 'node_modules/.bin', process.platform === 'win32' ? 'vite.cmd' : 'vite')) || !existsSync(dependencyReady)) {
  run(buildTools.command, [...buildTools.argsPrefix, 'ci', '--workspace', 'apps/desktop', '--ignore-scripts'], { cwd: hermesRoot, env: buildTools.env, windowsHide: true });
  writeFileSync(dependencyReady, manifest.sha + '\n');
}
// Build the native BOT Webapp before installing overlays for separate Dopi pages.
// Use a clean output location: the official builder retains chunks from the previous generation.
const hasWebapp = Number(manifest.version.split('.')[0]) >= 1;
const webappDist = resolve(hermesRoot, '.build/official-webapp');
if (hasWebapp) {
  reportStep('webapp');
  const cleanSource = resolve(appRoot, '../.runtime/hermes-agent-sources', manifest.sha);
  if (existsSync(resolve(desktopRoot, 'src/embed/parent-bridge.ts')) && !existsSync(resolve(cleanSource, 'apps/desktop/package.json'))) {
    run(selection.python || selectedRuntime(resolve(appRoot, '..')).python,
      [resolve(scriptDir, 'fetch-hermes-source.py'), manifest.sha, cleanSource, '--update']);
  }
  run(buildTools.command, [resolve(scriptDir, 'hermes-desktop-toolchain.mjs'), 'webapp', hermesRoot, cleanSource, webappDist],
    { cwd: hermesRoot, env: buildTools.env, windowsHide: true });
}
reportStep('management');
const viteEntry = resolve(desktopDependencyPath(hermesRoot, 'vite'), 'bin/vite.js');
const sourceParser = desktopSourceParser(hermesRoot);

// Share Hermes' own effort contract with the main process/global settings.
// The embedded picker imports @hermes/shared directly; neither surface owns a second scale.
writeIfChanged(selection.outputRoot ? resolve(dirname(outputRoot), 'hermesReasoning.generated.ts')
  : resolve(appRoot, 'electron/bots/hermesReasoning.generated.ts'),
  '// Generated from Hermes apps/shared/src/reasoning-effort.ts by build-hermes-capabilities.mjs.\n'
  + readFileSync(resolve(hermesRoot, 'apps/shared/src/reasoning-effort.ts'), 'utf8'));

// Resolve known upstream layouts at build time. An unknown future layout fails
// before touching output, rather than shipping a broken runtime fallback.
const entry = capabilitiesEntry(desktopRoot, sourceParser);
const pickerEntry = modelPickerEntry(desktopRoot, sourceParser);
const groupPlan = canonicalGroupEmbedPlan(desktopRoot, sourceParser);
const pickerPath = resolve(desktopRoot, 'src/components/model-picker.tsx');
writeIfChanged(pickerPath, modelPickerEmbedSource(readFileSync(pickerPath, 'utf8')));
writeIfChanged(resolve(desktopRoot, 'src/embed/capabilities-entry.ts'), entry);
writeIfChanged(resolve(desktopRoot, 'src/embed/upstream-model-picker.ts'), pickerEntry);
for (const relative of ['bootstrap.ts', 'embed/parent-bridge.ts', 'embed/kanban-root.tsx', 'embed/bots-root.tsx', 'embed/bot-capability-gateway.ts', 'embed/bot-session-open.ts', 'embed/bots-view.tsx', 'embed/native-chat.tsx', 'embed/native-chat-session.ts', 'embed/provider-activity.tsx', 'embed/provider-activity-types.d.ts', 'embed/chat-snapshot.ts', 'embed/agent-reply.tsx', 'embed/agent-reply-context.ts', 'embed/bot-model-controls.tsx', 'embed/bot-model-setup-notice.ts', 'embed/bot-defaults.tsx', 'embed/group-actions.tsx', 'embed/turn-failure-notice.ts', 'embed/skill-hub-frame.tsx', 'embed/file-preview.tsx']) {
  writeIfChanged(resolve(desktopRoot, 'src', relative), readFileSync(resolve(overlayRoot, relative), 'utf8'));
}
for (const edit of groupPlan.edits) writeIfChanged(edit.path, edit.source);
writeIfChanged(resolve(desktopRoot, 'src/embed/group-layout.css'), readFileSync(resolve(overlayRoot, 'embed/group-layout.css'), 'utf8'));
const profileEditorPath = resolve(desktopRoot, 'src/plugins/hermes-bots/edit-profile-dialog.tsx');
writeIfChanged(profileEditorPath, profileEditorEmbedSource(readFileSync(profileEditorPath, 'utf8')));
const threadEntry = resolve(desktopRoot, 'src/components/assistant-ui/thread/index.tsx');
const nativeSystemImport = "import { SystemMessage } from '@/components/assistant-ui/thread/system-message'";
const embeddedSystemImport = "import { EmbeddedSystemMessage as SystemMessage } from '@/embed/agent-reply'";
const threadSource = readFileSync(threadEntry, 'utf8');
if (!threadSource.includes(embeddedSystemImport)) {
  if (threadSource.split(nativeSystemImport).length !== 2) throw new Error('Pinned Hermes system message entry changed; review the reply adapter before building.');
  writeIfChanged(threadEntry, threadSource.replace(nativeSystemImport, embeddedSystemImport));
}
for (const { relative, source } of skillsPlan.edits) writeIfChanged(resolve(desktopRoot, relative), source);
const indexPath = resolve(desktopRoot, 'index.html');
const original = readFileSync(indexPath, 'utf8');
const nativeEntryPath = resolve(desktopRoot, 'src/entry.ts');
const boot = embeddedDesktopBootPlan(original, existsSync(nativeEntryPath) ? readFileSync(nativeEntryPath, 'utf8') : undefined);
if (boot.entry) writeIfChanged(nativeEntryPath, boot.entry);
let updated = boot.index;
const inlineBootScripts = [...updated.matchAll(/<script>([\s\S]*?)<\/script>/g)];
if (inlineBootScripts.length) {
  if (inlineBootScripts.length !== 1 || !inlineBootScripts[0][1].includes('hermes-boot-background')) {
    throw new Error('Pinned Hermes inline boot script changed; review before externalizing.');
  }
  // Keep the official pre-paint behavior under our strict script-src policy.
  writeIfChanged(resolve(desktopRoot, 'public/oxlyc-boot-theme.js'), inlineBootScripts[0][1]);
  updated = updated.replace(inlineBootScripts[0][0], '<script src="/oxlyc-boot-theme.js"></script>');
}
writeIfChanged(indexPath, updated);

const buildInputs = [
  resolve(desktopRoot, 'src'), resolve(desktopRoot, 'public'),
  resolve(hermesRoot, 'apps/shared'), resolve(hermesRoot, 'apps/plugin-sdk'),
  indexPath, resolve(desktopRoot, 'vite.config.ts'), resolve(desktopRoot, 'package.json'),
  resolve(hermesRoot, 'package.json'), resolve(hermesRoot, 'package-lock.json'),
  resolve(hermesRoot, 'pnpm-lock.yaml'), resolve(hermesRoot, 'pnpm-workspace.yaml'), resolve(hermesRoot, 'pm/lock.json'),
  resolve(hermesRoot, 'LICENSE'),
  overlayRoot, manifestPath, fileURLToPath(import.meta.url),
  resolve(scriptDir, 'hermes-desktop-build.mjs'), resolve(scriptDir, 'fetch-hermes-source.py'),
  resolve(scriptDir, 'hermes-build-npm.mjs'),
  resolve(scriptDir, 'hermes-desktop-toolchain.mjs'), resolve(scriptDir, 'official-hermes-runtime.py'),
  resolve(scriptDir, 'hermes-skills-embed.mjs'),
];
let stamp;
try { stamp = JSON.parse(readFileSync(buildStamp, 'utf8')); } catch { /* Rebuild outputs without provenance. */ }
if (process.env.OXLYC_FORCE_HERMES_DESKTOP_BUILD !== '1' && stamp?.sha === manifest.sha
  && (!hasWebapp || (desktopAssetsExist(resolve(outputRoot, 'webapp'))
    && existsSync(resolve(outputRoot, 'webapp/hermes-build.json'))
    && readFileSync(resolve(outputRoot, 'webapp/hermes-build.json'), 'utf8') === readFileSync(resolve(webappDist, 'hermes-build.json'), 'utf8')))
  && stamp?.entry === entry && stamp?.skillsLayout === skillsPlan.layout && desktopAssetsExist(outputRoot)
  && statSync(distIndex).mtimeMs >= Math.max(...buildInputs.map(latestMtime))) {
  const now = new Date();
  utimesSync(distIndex, now, now);
  if (hasWebapp) utimesSync(resolve(outputRoot, 'webapp/index.html'), now, now);
  console.log('Pinned Hermes Desktop ' + manifest.sha.slice(0, 12) + ' is current; skipping rebuild.');
  process.exit(0);
}

buildHermesDesktopOutput(outputRoot, { candidate: Boolean(selection.outputRoot) }, directory => {
  run(buildTools.command, [viteEntry, 'build', '--outDir', directory, '--emptyOutDir'], { cwd: desktopRoot, env: buildTools.env });
  if (hasWebapp) {
    cpSync(webappDist, resolve(directory, 'webapp'), { recursive: true });
    // On Windows the copied index can retain its upstream build timestamp.
    // The launcher uses its publication time as a build-freshness sentinel.
    const now = new Date();
    utimesSync(resolve(directory, 'webapp/index.html'), now, now);
  }
  writeFileSync(resolve(directory, 'LICENSE-Hermes.txt'), readFileSync(resolve(hermesRoot, 'LICENSE'), 'utf8'));
  writeFileSync(resolve(directory, 'oxlyc-build.json'), JSON.stringify({ ...manifest, entry, skillsLayout: skillsPlan.layout }, null, 2) + '\n');
});
