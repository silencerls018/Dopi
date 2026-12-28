const fs = require('node:fs');
const path = require('node:path');
const { excludedClient } = require('./agent-runtime.cjs');

// An isolated Canvas build has no access to the full edition's runtime assets.
// Stage the bridge before dependency discovery, and generate the same integrity
// manifest and unpacking rules used by the main Windows app.
exports.stageCanvasAgentRuntime = function(root, stage) {
  const pkg = require('../../package.json');
  const node = pkg.build.win.extraResources.find(item => item.to === 'node-runtime');
  const bridge = 'resources/doubao-bridge';
  const helper = 'resources/hermes-native-bots/prepare_home.py';
  // A filter also avoids Node 22's native directory-copy path which garbles
  // non-ASCII destination directories on Windows systems using legacy code pages.
  fs.cpSync(path.join(root, bridge), path.join(stage, bridge), {
    recursive: true, filter: source => fs.lstatSync(source).isDirectory() ||
      /\.mjs$/.test(source) || ['LICENSE.doubao-cli', 'upstream.json', 'README.md'].includes(path.basename(source)),
  });
  fs.mkdirSync(path.dirname(path.join(stage, helper)), { recursive: true });
  fs.copyFileSync(path.join(root, helper), path.join(stage, helper));
  const checks = require('./windows-runtime.cjs').stageWindowsRuntimeChecks(stage);
  return {
    files: { from: checks, to: '.', filter: ['runtime-integrity.cjs', 'resources/runtime-integrity.json'] },
    asarUnpack: [...pkg.build.asarUnpack, ...pkg.build.win.asarUnpack],
    node: { ...node, from: path.resolve(root, node.from) },
  };
};

function installedPackage(name, start) {
  let dir = start;
  while (true) {
    const candidate = path.join(dir, 'node_modules', name);
    if (fs.existsSync(path.join(candidate, 'package.json'))) return fs.realpathSync(candidate);
    const parent = path.dirname(dir);
    if (parent === dir) return null;
    dir = parent;
  }
}
function supportsWindows(pkg) {
  const allows = (list, value) => !list || (!list.includes('!' + value) && (!list.some(x => !x.startsWith('!')) || list.includes(value)));
  return allows(pkg.os, 'win32') && allows(pkg.cpu, 'x64');
}
exports.copyRuntimeDependencies = async function(root, stage) {
  const { collectRuntimeDependencies } = await import('./runtime-dependencies.mjs');
  // Match the clean-build verifier: the bundled gateway and companion processes
  // can use dynamic imports or require.resolve that a .js-only regex misses.
  const names = [...collectRuntimeDependencies([
    path.join(stage, 'dist-electron'),
    path.join(stage, 'resources/music-workbench'),
    path.join(stage, 'resources/doubao-bridge'),
  ]).keys()].sort();
  const roots = new Map(names.map(name => {
    const source = installedPackage(name, root);
    if (!source) throw new Error(`Missing runtime dependency: ${name}`);
    return [name, source];
  }));
  let packages = 0;
  function copy(source, destination, available) {
    if (fs.existsSync(destination)) return;
    const pkg = JSON.parse(fs.readFileSync(path.join(source, 'package.json'), 'utf8'));
    fs.cpSync(source, destination, { recursive: true, filter: file => {
      const relative = path.relative(source, file).replaceAll('\\', '/');
      if (excludedClient.test(pkg.name + '/' + relative)) return false;
      return !relative.split('/').some(p => ['node_modules', '.git', 'test', 'tests', '__tests__', '__pycache__', 'examples'].includes(p))
        && !/\.(map|ts|tsx)$/.test(file) && !/^\.env/.test(path.basename(file));
    } });
    packages++;
    const inherited = new Map(available);
    inherited.set(pkg.name, source);
    const deps = { ...pkg.dependencies, ...pkg.optionalDependencies };
    // Required peers such as zod are runtime dependencies too. Optional UI peers
    // are omitted: the renderer already bundles its own React and Three.js.
    for (const [name, version] of Object.entries(pkg.peerDependencies || {})) {
      if (!pkg.peerDependenciesMeta?.[name]?.optional) deps[name] = version;
    }
    for (const name of Object.keys(deps)) {
      const dep = installedPackage(name, source);
      if (!dep) {
        if (pkg.optionalDependencies?.[name]) continue;
        throw new Error(`Missing ${name}, needed by ${pkg.name}`);
      }
      if (!supportsWindows(JSON.parse(fs.readFileSync(path.join(dep, 'package.json'), 'utf8')))) continue;
      if (inherited.get(name) === dep) continue;
      copy(dep, path.join(destination, 'node_modules', name), inherited);
    }
  }
  const dependencies = {};
  for (const [name, source] of roots) {
    copy(source, path.join(stage, 'node_modules', name), roots);
    const pkg = JSON.parse(fs.readFileSync(path.join(source, 'package.json'), 'utf8'));
    dependencies[name] = pkg.name === name ? pkg.version : `npm:${pkg.name}@${pkg.version}`;
  }
  console.log(`[canvas] copied ${packages} runtime packages; no build tools or development dependencies`);
  return dependencies;
};
