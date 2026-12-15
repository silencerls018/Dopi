import { copyFileSync, cpSync, existsSync, mkdirSync, readFileSync, readdirSync, renameSync, rmSync } from 'node:fs';
import { basename, dirname, resolve } from 'node:path';
import { randomUUID } from 'node:crypto';
import { createRequire } from 'node:module';
import { compareReleaseVersions, deploymentReleasePath, readDeploymentRelease } from './hermes-deployment.mjs';

// Deployment selects both versions, but the renderer always has its own source
// cache: overlays must never alter the executing Agent's official source.
export function selectedHermesDesktopSource(appRoot) {
  let manifestPath = resolve(appRoot, 'hermes-desktop.json');
  let manifest = JSON.parse(readFileSync(manifestPath, 'utf8'));
  if (!/^[a-f0-9]{40}$/.test(manifest.sha || '') || compareReleaseVersions(manifest.version, '0.0.0') === null) {
    throw new Error('hermes-desktop.json must pin a full Hermes commit');
  }
  const deployment = readDeploymentRelease(resolve(appRoot, '..'));
  if (deployment && compareReleaseVersions(deployment.version, manifest.version) >= 0) {
    manifest = { version: deployment.version, sha: deployment.sha };
    manifestPath = deploymentReleasePath(resolve(appRoot, '..'));
  }
  return { manifest, manifestPath, sourceRoot: resolve(appRoot, '../.runtime/hermes-desktop-sources', manifest.sha) };
}

// In-app updates build the checked release without advancing the active selection.
export function candidateHermesDesktopSource(appRoot, requestFile) {
  const request = JSON.parse(readFileSync(requestFile, 'utf8'));
  const outputRoot = resolve(request.output || '');
  const transaction = dirname(outputRoot);
  if (!/^[a-f0-9]{40}$/.test(request.sha || '') || !/^\d+\.\d+\.\d+$/.test(request.version || '')
    || dirname(transaction) !== resolve(appRoot, '.generated') || !basename(transaction).startsWith('.hermes-update-')
    || basename(outputRoot) !== 'hermes-desktop' || resolve(requestFile) !== resolve(transaction, 'request.json')) {
    throw new Error('Invalid Hermes desktop candidate request');
  }
  return { manifest: { version: request.version, sha: request.sha }, manifestPath: requestFile,
    sourceRoot: resolve(appRoot, '../.runtime/hermes-desktop-sources', request.sha), outputRoot, python: request.python };
}

// Use the candidate's compiler in packaged builds; development/tests already
// have TypeScript. No parser or build dependency is added to the running Agent.
export function desktopSourceParser(root) {
  return createRequire(root ? resolve(root, 'package.json') : import.meta.url)('typescript');
}

function syntax(source, ts) {
  const file = ts.createSourceFile('hermes-adapter.tsx', source, ts.ScriptTarget.Latest, true, ts.ScriptKind.TSX);
  if (file.parseDiagnostics.length) throw Error('Hermes desktop source is invalid; current runtime retained');
  const all = [];
  const visit = node => { all.push(node); ts.forEachChild(node, visit); };
  visit(file);
  const imported = (module, name) => file.statements.flatMap(statement =>
    ts.isImportDeclaration(statement) && statement.moduleSpecifier.text === module
      && !statement.importClause?.isTypeOnly && statement.importClause?.namedBindings && ts.isNamedImports(statement.importClause.namedBindings)
      ? statement.importClause.namedBindings.elements.filter(item => !item.isTypeOnly && (item.propertyName || item.name).text === name).map(item => item.name.text) : []);
  return { file, all, imported };
}

function callableExport(source, name, ts) {
  const { file } = syntax(source, ts);
  const callable = new Set(), exported = new Map();
  for (const statement of file.statements) {
    const direct = statement.modifiers?.some(modifier => modifier.kind === ts.SyntaxKind.ExportKeyword)
      && !statement.modifiers?.some(modifier => modifier.kind === ts.SyntaxKind.DefaultKeyword);
    if (ts.isFunctionDeclaration(statement) && statement.name && statement.body) {
      callable.add(statement.name.text);
      if (direct) exported.set(statement.name.text, statement.name.text);
    }
    if (ts.isVariableStatement(statement)) for (const declaration of statement.declarationList.declarations) {
      const value = declaration.initializer;
      if (ts.isIdentifier(declaration.name) && value && (ts.isArrowFunction(value) || ts.isFunctionExpression(value) || ts.isCallExpression(value))) {
        callable.add(declaration.name.text);
        if (direct) exported.set(declaration.name.text, declaration.name.text);
      }
    }
    if (ts.isExportDeclaration(statement) && !statement.moduleSpecifier && !statement.isTypeOnly && statement.exportClause && ts.isNamedExports(statement.exportClause)) {
      for (const item of statement.exportClause.elements) if (!item.isTypeOnly) exported.set(item.name.text, (item.propertyName || item.name).text);
    }
  }
  return callable.has(exported.get(name));
}

export function capabilitiesEntry(desktopRoot, ts = desktopSourceParser()) {
  for (const [module, component] of [['capabilities', 'CapabilitiesView'], ['skills', 'SkillsView']]) {
    const file = resolve(desktopRoot, 'src/app', module, 'index.tsx');
    if (existsSync(file) && callableExport(readFileSync(file, 'utf8'), component, ts)) {
      return `export { ${component} as HermesCapabilitiesView } from '@/app/${module}';\n`;
    }
  }
  throw new Error('Pinned Hermes Desktop has no supported CapabilitiesView or SkillsView entry. Update the Dopi embed adapter before changing hermes-desktop.json.');
}

// Re-export the upstream UI instead of maintaining a copied picker. Resolve
// its public exports before altering build outputs so an incompatible future
// desktop update retains the working renderer and gives an actionable error.
export function modelPickerEntry(desktopRoot, ts = desktopSourceParser()) {
  const picker = resolve(desktopRoot, 'src/components/model-picker.tsx');
  const guard = resolve(desktopRoot, 'src/lib/guarded-model-switch.ts');
  if (!existsSync(picker) || !callableExport(readFileSync(picker, 'utf8'), 'ModelPickerDialog', ts)
    || !existsSync(guard) || !callableExport(readFileSync(guard, 'utf8'), 'surfaceModelSwitchConfirm', ts)) {
    throw new Error('Pinned Hermes model picker API changed; update the Dopi model adapter before changing hermes-desktop.json. The previous renderer is retained.');
  }
  return "export { ModelPickerDialog } from '@/components/model-picker';\nexport { surfaceModelSwitchConfirm } from '@/lib/guarded-model-switch';\n";
}

// The BOT catalog is managed in DOPI settings. Add an opt-out to the official
// picker in the renderer cache only; all other callers retain upstream behavior.
export function modelPickerEmbedSource(source) {
  // Hermes 1.0.3 enriches the provider rows with live usage before applying
  // custom models. Keep that data even when Dopi restricts the catalog.
  const inputs = ['modelOptions.data?.providers', 'rows'].filter(input =>
    source.includes(`withCustomModels(${input} ?? [], customModels)`));
  const incompatible = () => new Error('Pinned Hermes custom model picker changed; review the embedded catalog-only adapter before building.');
  if (inputs.length !== 1) throw incompatible();
  const providers = `${inputs[0]} ?? []`;
  const changes = [
    ['  contentClassName?: string\n', '  contentClassName?: string\n  allowCustomModels?: boolean\n'],
    ['  contentClassName\n}: ModelPickerDialogProps', '  contentClassName,\n  allowCustomModels = true\n}: ModelPickerDialogProps'],
    [`  const providers = withCustomModels(${providers}, customModels)`,
      `  const providers = allowCustomModels\n    ? withCustomModels(${providers}, customModels)\n    : ${providers}`],
    ['              offerCustom={slugEntry}\n', '              offerCustom={slugEntry}\n              allowCustomModels={allowCustomModels}\n'],
    ['          <Button className="mr-auto" onClick={enterSlug} variant="ghost">\n            {copy.addCustomModelAction}\n          </Button>',
      '          {allowCustomModels && <Button className="mr-auto" onClick={enterSlug} variant="ghost">\n            {copy.addCustomModelAction}\n          </Button>}'],
    ['  offerCustom,\n  search\n}: {', '  offerCustom,\n  allowCustomModels,\n  search\n}: {'],
    ['  offerCustom: boolean\n  search: string', '  offerCustom: boolean\n  allowCustomModels: boolean\n  search: string'],
    ['  const customSlug = offerCustom || !hasMatches ? customModelCandidate(search, configured) : null',
      '  const customSlug = allowCustomModels && (offerCustom || !hasMatches) ? customModelCandidate(search, configured) : null'],
  ];
  let result = source.replace(/\r\n/g, '\n');
  for (const [before, after] of changes) {
    if (result.includes(after)) continue;
    if (result.split(before).length !== 2) throw incompatible();
    result = result.replace(before, after);
  }
  return result;
}

export function desktopAssetsExist(outputRoot) {
  const index = resolve(outputRoot, 'index.html');
  if (!existsSync(index)) return false;
  const html = readFileSync(index, 'utf8');
  const entry = html.match(/src="\.\/(assets\/[^"']+\.js)"/)?.[1];
  return Boolean(entry && !entry.includes('..') && existsSync(resolve(outputRoot, entry)));
}

export function profileEditorEmbedSource(source) {
  if (source.includes("from '@/embed/bot-defaults'")) return source;
  const footer = /<DialogFooter(?:\s+[^<>]*)?>/g;
  if ([...source.matchAll(footer)].length !== 1) throw Error('Pinned Hermes profile editor footer changed.');
  return "import { BundledBotDefaults } from '@/embed/bot-defaults'\n" + source.replace(footer,
    match => match + '\n          <BundledBotDefaults profile={bot.name} disabled={busy} onBusy={setBusy} onRestored={onClose} />');
}

export function embeddedDesktopBootPlan(index, nativeEntry) {
  if (index.split('/src/bootstrap.ts').length === 2 && !index.includes('/src/entry.ts') && !index.includes('/src/main.tsx')) return { index };
  if (index.split('/src/main.tsx').length === 2 && !index.includes('/src/entry.ts')) {
    return { index: index.replace('/src/main.tsx', '/src/bootstrap.ts') };
  }
  const hydration = "void bootRenderer(() => import('./main')).catch(showBootFailure)";
  const embeddedHydration = "void bootRenderer(() => import('./bootstrap')).catch(showBootFailure)";
  if (index.split('/src/entry.ts').length === 2 && !index.includes('/src/main.tsx')
    && typeof nativeEntry === 'string' && (nativeEntry.split(hydration).length === 2 || nativeEntry.split(embeddedHydration).length === 2)
    && nativeEntry.includes("import { bootRenderer } from './lib/ui-preferences/boot'")
    && nativeEntry.includes("import { showBootFailure } from './lib/boot-failure'")) {
    // Preserve upstream preference hydration before any embedded app store is
    // imported; changing index directly would bypass that ordering guarantee.
    return { index, entry: nativeEntry.replace(hydration, embeddedHydration) };
  }
  throw Error('Official desktop entry changed; current runtime retained');
}

// Keep the official catalog and routing, wrapping only its actionless row.
export function canonicalGroupActionsSource(source, ts = desktopSourceParser()) {
  const entry = "import { CanonicalGroupActions } from '@/embed/group-actions'\n";
  const { file, all, imported } = syntax(source, ts);
  const fail = reason => { throw Error(`Hermes group catalog changed: ${reason}; current runtime retained.`); };
  const tags = all.filter(node => ts.isJsxSelfClosingElement(node) || ts.isJsxOpeningElement(node));
  const rows = names => tags.filter(node => names.includes(node.tagName.getText(file)));
  const attribute = (row, name) => row.attributes.properties.find(item => ts.isJsxAttribute(item) && item.name.text === name);
  const expression = (row, name) => {
    const value = attribute(row, name)?.initializer;
    return value && ts.isJsxExpression(value) ? value.expression : undefined;
  };
  const property = (node, object, name) => node && ts.isPropertyAccessExpression(node) && node.expression.getText(file) === object && node.name.text === name;
  const native = imported('./canonical-group-row', 'CanonicalGroupRow');
  const shim = imported('@/embed/group-actions', 'CanonicalGroupActions');
  if (native.length) {
    const matches = rows(native);
    if (shim.length || matches.length !== 1) fail('expected one official group row without a duplicate Dopi action wrapper');
    // These are the integration points we consume. Extra props, their order,
    // formatting and the upstream deletion implementation belong to Hermes.
    const row = matches[0];
    for (const name of ['key', 'name', 'onOpen', 'onDelete']) {
      const value = expression(row, name);
      if (!value || [ts.SyntaxKind.NullKeyword, ts.SyntaxKind.FalseKeyword].includes(value.kind)
        || ts.isIdentifier(value) && value.text === 'undefined') fail(`official group row is missing ${name}`);
      if (name.startsWith('on') && ![ts.isArrowFunction, ts.isFunctionExpression, ts.isIdentifier, ts.isPropertyAccessExpression, ts.isCallExpression].some(check => check(value))) {
        fail(`official group row has an invalid ${name} callback`);
      }
    }
    if (row.attributes.properties.some(ts.isJsxSpreadAttribute)) fail('official group row callbacks are hidden by a spread');
    return source;
  }
  if (shim.length) {
    const matches = rows(shim);
    if (matches.length !== 1 || !expression(matches[0], 'onDeleted')) fail('invalid existing Dopi group wrapper');
    return source;
  }
  const buttons = rows(['Button']).filter(row => {
    const handler = expression(row, 'onClick');
    const call = handler && ts.isArrowFunction(handler) ? handler.body : undefined;
    return property(expression(row, 'key'), 'room', 'key') && call && ts.isCallExpression(call)
      && call.expression.getText(file) === 'onOpen' && call.arguments.length === 2
      && property(call.arguments[0], 'room', 'key') && ts.isStringLiteral(call.arguments[1]) && call.arguments[1].text === 'key';
  });
  if (buttons.length !== 1 || !ts.isJsxElement(buttons[0].parent)) fail('no supported native or legacy group row');
  const button = buttons[0], element = button.parent, key = attribute(button, 'key');
  const child = source.slice(element.getStart(file), key.getStart(file)) + source.slice(key.end, element.end);
  const wrapped = `<CanonicalGroupActions key={room.key} room={room} onDeleted={() => setRooms(current => current.filter(row => row.key !== room.key))}>${child}</CanonicalGroupActions>`;
  return entry + source.slice(0, element.getStart(file)) + wrapped + source.slice(element.end);
}

// 0.23 moves gateway rows from the registry into the roster, and the row now
// owns its confirmation/disband action. Verify that complete native wiring;
// the registry's lack of JSX alone must never mean the actions can be skipped.
export function canonicalGroupEmbedPlan(desktopRoot, ts = desktopSourceParser()) {
  const directory = resolve(desktopRoot, 'src/plugins/hermes-bots');
  const registry = resolve(directory, 'canonical-group-registry.tsx');
  const source = readFileSync(registry, 'utf8');
  const exports = ['useGatewayGroupRooms', 'bindGatewayGroupRoom', 'disbandGatewayGroupRoom'];
  if (!exports.every(name => callableExport(source, name, ts))) {
    const adapted = canonicalGroupActionsSource(source, ts);
    return { layout: 'registry', edits: adapted === source ? [] : [{ path: registry, source: adapted }] };
  }
  const fail = reason => { throw Error(`Hermes group catalog changed: ${reason}; current runtime retained.`); };
  const read = name => {
    const file = resolve(directory, name);
    if (!existsSync(file)) fail(`native roster is missing ${name}`);
    return readFileSync(file, 'utf8');
  };
  const roster = syntax(read('roster-pane.tsx'), ts);
  const rowSource = read('canonical-group-row.tsx');
  const row = syntax(rowSource, ts);
  const elements = (tree, names) => tree.all.filter(node =>
    (ts.isJsxSelfClosingElement(node) || ts.isJsxOpeningElement(node)) && names.includes(node.tagName.getText(tree.file)));
  const expression = (element, name) => {
    const initializer = element.attributes.properties.find(item => ts.isJsxAttribute(item) && item.name.text === name)?.initializer;
    return initializer && ts.isJsxExpression(initializer) ? initializer.expression : undefined;
  };
  const callTo = (node, names) => node && ts.isCallExpression(node) && ts.isIdentifier(node.expression) && names.includes(node.expression.text);
  const callbackCall = node => node && ts.isArrowFunction(node) && ts.isCallExpression(node.body) ? node.body : undefined;
  const nativeRows = elements(roster, roster.imported('./canonical-group-row', 'CanonicalGroupRow'));
  if (nativeRows.length !== 1 || roster.imported('@/embed/group-actions', 'CanonicalGroupActions').length) fail('expected one native roster group row');
  const native = nativeRows[0];
  if (native.attributes.properties.some(ts.isJsxSpreadAttribute)) fail('native roster row callbacks are hidden by a spread');
  const room = expression(native, 'room'), key = expression(native, 'key');
  if (!room || !ts.isIdentifier(room) || !key || !ts.isPropertyAccessExpression(key)
    || !ts.isIdentifier(key.expression) || key.expression.text !== room.text || key.name.text !== 'key') fail('native roster row is missing its room identity');
  const open = callbackCall(expression(native, 'onOpen'));
  const bind = open?.arguments[0];
  if (!open || open.arguments.length !== 2 || !ts.isStringLiteral(open.arguments[1]) || open.arguments[1].text !== 'key'
    || !callTo(bind, roster.imported('./canonical-group-registry', 'bindGatewayGroupRoom'))
    || bind.arguments.length !== 1 || !ts.isIdentifier(bind.arguments[0]) || bind.arguments[0].text !== room.text) fail('native roster row is missing its bound open action');
  const hooks = roster.imported('./canonical-group-registry', 'useGatewayGroupRooms');
  if (!roster.all.some(node => callTo(node, hooks))) fail('native roster is missing the gateway room query');
  if (!callableExport(rowSource, 'CanonicalGroupRow', ts)) fail('native group row export is missing');
  const confirmations = elements(row, row.imported('@hermes/plugin-sdk', 'ConfirmDialog'));
  const disband = row.imported('./canonical-group-registry', 'disbandGatewayGroupRoom');
  const wired = confirmations.filter(element => {
    const call = callbackCall(expression(element, 'onConfirm'));
    return !element.attributes.properties.some(ts.isJsxSpreadAttribute) && callTo(call, disband)
      && call.arguments.length >= 1 && ts.isIdentifier(call.arguments[0]) && call.arguments[0].text === 'room';
  });
  if (wired.length !== 1) fail('native group row is missing its confirmed disband action');
  return { layout: 'native-roster', edits: [] };
}

export function buildHermesDesktopOutput(outputRoot, { candidate }, build) {
  // The validated update request already points inside an unpublished transaction.
  // Vite/Windows may still hold its output directory after the build has exited.
  if (candidate) {
    build(outputRoot);
    if (!desktopAssetsExist(outputRoot)) throw new Error('Hermes Desktop candidate build is incomplete');
    return;
  }
  const stagingRoot = resolve(dirname(outputRoot), '.hermes-desktop-build-' + randomUUID());
  mkdirSync(stagingRoot, { recursive: true });
  try {
    build(stagingRoot);
    publishHermesDesktop(outputRoot, stagingRoot);
  } finally {
    removeBuildDirectory(stagingRoot);
  }
}

function removeBuildDirectory(directory) {
  try { rmSync(directory, { recursive: true, force: true, maxRetries: 3 }); }
  catch (error) { console.warn(`Hermes Desktop cache cleanup deferred: ${directory}: ${error.message}`); }
}

function isWindowsSharingError(error) {
  return process.platform === 'win32' && ['EPERM', 'EBUSY', 'EACCES'].includes(error.code);
}

// Build into a sibling staging directory so a failed build cannot empty the
// last working renderer. Restore it if the final rename fails.
export function publishHermesDesktop(outputRoot, stagingRoot, rename = renameSync) {
  if (basename(outputRoot) !== 'hermes-desktop' || dirname(outputRoot) !== dirname(stagingRoot)
    || !basename(stagingRoot).startsWith('.hermes-desktop-build-')) {
    throw new Error('Invalid Hermes desktop publication paths');
  }
  if (!desktopAssetsExist(stagingRoot)) throw new Error('Hermes Desktop build is incomplete; retaining the previous renderer');
  const backup = resolve(dirname(outputRoot), `.hermes-desktop-backup-${randomUUID()}`);
  const hadOutput = existsSync(outputRoot);
  if (hadOutput) {
    try { rename(outputRoot, backup); }
    catch (error) {
      if (!isWindowsSharingError(error)) throw error;
      // Windows can hold a directory handle after a browser closes. Publish
      // immutable assets first and swap only the entry last; keep old chunks
      // available to already-open pages. No active browser needs to be killed.
      for (const name of readdirSync(stagingRoot)) {
        if (['index.html', 'oxlyc-build.json'].includes(name)) continue;
        cpSync(resolve(stagingRoot, name), resolve(outputRoot, name), { recursive: true });
      }
      const entry = resolve(outputRoot, `.index-${randomUUID()}.html`);
      try {
        copyFileSync(resolve(stagingRoot, 'index.html'), entry);
        rename(entry, resolve(outputRoot, 'index.html'));
        if (existsSync(resolve(stagingRoot, 'oxlyc-build.json'))) copyFileSync(resolve(stagingRoot, 'oxlyc-build.json'), resolve(outputRoot, 'oxlyc-build.json'));
      } finally { rmSync(entry, { force: true }); }
      return;
    }
  }
  try {
    try { rename(stagingRoot, outputRoot); }
    catch (error) {
      if (!isWindowsSharingError(error)) throw error;
      // Vite's original directory can remain held even when no reader has
      // opened the destination. Finish a separate copy before exposing it.
      const copy = resolve(dirname(outputRoot), `.hermes-desktop-build-${randomUUID()}`);
      try {
        cpSync(stagingRoot, copy, { recursive: true });
        rename(copy, outputRoot);
      } finally { removeBuildDirectory(copy); }
    }
  } catch (error) {
    if (hadOutput) rename(backup, outputRoot);
    throw error;
  }
  if (hadOutput) removeBuildDirectory(backup);
}
