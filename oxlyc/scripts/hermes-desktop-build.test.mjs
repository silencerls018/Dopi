import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { capabilitiesEntry, modelPickerEntry, modelPickerEmbedSource, canonicalGroupActionsSource, canonicalGroupEmbedPlan, buildHermesDesktopOutput, publishHermesDesktop, selectedHermesDesktopSource, candidateHermesDesktopSource, embeddedDesktopBootPlan } from './hermes-desktop-build.mjs';

it('keeps official preference hydration ahead of embedded store imports', () => {
  const entry = "import { showBootFailure } from './lib/boot-failure'\nimport { bootRenderer } from './lib/ui-preferences/boot'\nvoid bootRenderer(() => import('./main')).catch(showBootFailure)";
  const index = '<script type="module" src="/src/entry.ts"></script>';
  expect(embeddedDesktopBootPlan(index, entry)).toEqual({ index, entry: entry.replace("import('./main')", "import('./bootstrap')") });
  const prepared = embeddedDesktopBootPlan(index, entry);
  expect(embeddedDesktopBootPlan(prepared.index, prepared.entry)).toEqual(prepared);
  expect(embeddedDesktopBootPlan('<script src="/src/main.tsx"></script>')).toEqual({ index: '<script src="/src/bootstrap.ts"></script>' });
  expect(embeddedDesktopBootPlan('<script src="/src/bootstrap.ts"></script>')).toEqual({ index: '<script src="/src/bootstrap.ts"></script>' });
  expect(() => embeddedDesktopBootPlan(index, entry.replace('bootRenderer(()', 'unknownBoot(()'))).toThrow('desktop entry changed');
});

const roots = [];
const nativeGroupSource = `import { CanonicalGroupRow } from './canonical-group-row'
export function CanonicalGroupList({ onOpen }) {
  return rooms.map(room => <CanonicalGroupRow key={room.key} memberCount={room.memberCount} name={room.name}
    onDelete={() => disbandListedRoom(room, labels.disbanded(room.name))} onOpen={() => onOpen(room.key, 'key')} />)
}`;
it.each([
  ['0.22.6 row', nativeGroupSource],
  ['0.22.7 member avatars and live status', nativeGroupSource.replace('key={room.key}', 'binding={room.binding} key={room.key} members={room.members}')],
  ['formatting, attribute order, import alias and internal deletion refactor', nativeGroupSource
    .replace("import { CanonicalGroupRow } from './canonical-group-row'", 'import { CanonicalGroupRow as RoomRow } from "./canonical-group-row";')
    .replace('<CanonicalGroupRow key={room.key} memberCount={room.memberCount} name={room.name}', '<RoomRow\n name = { room.name } /* extra visual props */ binding={room.binding}\n key = { room.key } memberCount={room.memberCount}')
    .replace('disbandListedRoom(room, labels.disbanded(room.name))', 'roomActions.remove(room)')
    .replace("'key'", '"key"').replaceAll('\n', '\r\n')],
])('preserves official group actions unchanged for %s', (_name, source) => {
  expect(canonicalGroupActionsSource(source)).toBe(source);
});
it.each(['key', 'name', 'onOpen', 'onDelete'])('rejects missing native row integration point %s', name => {
  expect(() => canonicalGroupActionsSource(nativeGroupSource.replace(`${name}=`, `removed_${name}=`))).toThrow(`missing ${name}`);
});
it('rejects misleading comments, missing imports, duplicate rows and callbacks overwritten by spreads', () => {
  expect(() => canonicalGroupActionsSource(`/* ${nativeGroupSource} */\nexport const empty = true`)).toThrow('group catalog changed');
  expect(() => canonicalGroupActionsSource(nativeGroupSource.replace("import { CanonicalGroupRow } from './canonical-group-row'", ''))).toThrow('group catalog changed');
  expect(() => canonicalGroupActionsSource(nativeGroupSource + '\nconst duplicate = <CanonicalGroupRow />')).toThrow('expected one official group row');
  expect(() => canonicalGroupActionsSource(nativeGroupSource.replace('/>)', '{...unknown} />)'))).toThrow('hidden by a spread');
  expect(() => canonicalGroupActionsSource(nativeGroupSource.replace('onDelete={() => disbandListedRoom(room, labels.disbanded(room.name))}', 'onDelete={undefined}'))).toThrow('missing onDelete');
  expect(() => canonicalGroupActionsSource(nativeGroupSource.replace('onDelete={() => disbandListedRoom(room, labels.disbanded(room.name))}', 'onDelete={123}'))).toThrow('invalid onDelete callback');
});

it('adds group actions only to the supported official row and refuses unknown upstream layouts', () => {
  const row = '<Button key={room.key} onClick={() => onOpen(room.key, \'key\')} variant="ghost">{room.name}</Button>';
  const patched = canonicalGroupActionsSource(row);
  expect(patched).toContain('onOpen(room.key, \'key\')');
  expect(patched).toContain('onDeleted={() => setRooms(current => current.filter(row => row.key !== room.key))}');
  expect(canonicalGroupActionsSource(patched)).toBe(patched);
  expect(() => canonicalGroupActionsSource('<NewOfficialGroupList />')).toThrow('group catalog changed');
});
it('adapts a reformatted legacy row once while retaining its other attributes', () => {
  const row = `<Button aria-label={room.name} variant='ghost' onClick={ () => onOpen( room.key, "key" ) } key = {room.key}>{room.name}</Button>`;
  const patched = canonicalGroupActionsSource(row);
  expect(patched).toContain('aria-label={room.name}');
  expect(patched).toContain('onClick={ () => onOpen( room.key, "key" ) }');
  expect(patched.match(/key\s*=/g)).toHaveLength(1);
  expect(canonicalGroupActionsSource(patched)).toBe(patched);
});
function fixture() {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'oxlyc-hermes-build-'));
  roots.push(root);
  return root;
}
function write(root, relative, text) {
  const file = path.join(root, relative);
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, text);
}
function renderer(root, name) {
  write(root, 'index.html', '<script src="./assets/' + name + '.js"></script>');
  write(root, 'assets/' + name + '.js', 'export {};');
}
afterEach(() => { for (const root of roots.splice(0)) fs.rmSync(root, { recursive: true, force: true }); });

const groupDirectory = 'src/plugins/hermes-bots/';
// 0.23 native ownership: the registry supplies data/binding, the roster opens
// the bound room and the row itself confirms disbanding on its own gateway.
const rosterGroupFixture = {
  'canonical-group-registry.tsx': `export function useGatewayGroupRooms() { return [] }
export function bindGatewayGroupRoom(room) { return room.key }
export async function disbandGatewayGroupRoom(room, message) { await remove(room.binding, message) }`,
  'roster-pane.tsx': `import { bindGatewayGroupRoom, useGatewayGroupRooms } from './canonical-group-registry'
import { CanonicalGroupRow } from './canonical-group-row'
export function RosterPane() {
  const gatewayRooms = useGatewayGroupRooms()
  return gatewayRooms.map(gateway => <CanonicalGroupRow active={false} key={gateway.key}
    onOpen={() => openGroupChat(bindGatewayGroupRoom(gateway), 'key')} room={gateway} />)
}`,
  'canonical-group-row.tsx': `import { ConfirmDialog } from '@hermes/plugin-sdk'
import { disbandGatewayGroupRoom } from './canonical-group-registry'
export function CanonicalGroupRow({ onOpen, room }) {
  return <><button onClick={onOpen}>{room.name}</button><ConfirmDialog
    onConfirm={() => disbandGatewayGroupRoom(room, labels.disbanded(room.name))} /></>
}`,
};
function groupFixture(files = rosterGroupFixture) {
  const root = fixture();
  for (const [name, source] of Object.entries(files)) write(root, groupDirectory + name, source);
  return root;
}

describe('native group roster ownership', () => {
  it('accepts the 0.23 split without rewriting upstream data, routing or delete actions', () => {
    const root = groupFixture();
    expect(canonicalGroupEmbedPlan(root)).toEqual({ layout: 'native-roster', edits: [] });
    for (const [name, source] of Object.entries(rosterGroupFixture)) {
      expect(fs.readFileSync(path.join(root, groupDirectory, name), 'utf8')).toBe(source);
    }
  });
  it('allows import aliases and formatting changes in the native split', () => {
    const files = { ...rosterGroupFixture };
    files['roster-pane.tsx'] = files['roster-pane.tsx']
      .replaceAll('bindGatewayGroupRoom', 'bindRoom').replace('import { bindRoom,', 'import { bindGatewayGroupRoom as bindRoom,')
      .replaceAll('CanonicalGroupRow', 'RoomRow').replace('import { RoomRow }', 'import { CanonicalGroupRow as RoomRow }');
    files['canonical-group-row.tsx'] = files['canonical-group-row.tsx']
      .replaceAll('ConfirmDialog', 'Confirm').replace('import { Confirm }', 'import { ConfirmDialog as Confirm }')
      .replaceAll('disbandGatewayGroupRoom', 'disband').replace('import { disband }', 'import { disbandGatewayGroupRoom as disband }');
    expect(canonicalGroupEmbedPlan(groupFixture(files)).edits).toEqual([]);
  });
  it.each([
    ['roster-pane.tsx', 'room={gateway}', 'room={anotherRoom}', 'room identity'],
    ['roster-pane.tsx', "'key'", "'name'", 'bound open action'],
    ['roster-pane.tsx', 'bindGatewayGroupRoom(gateway)', 'gateway.key', 'bound open action'],
    ['roster-pane.tsx', 'useGatewayGroupRooms()', 'unrelatedRooms()', 'gateway room query'],
    ['roster-pane.tsx', 'room={gateway}', 'room={gateway} {...unknown}', 'hidden by a spread'],
    ['canonical-group-row.tsx', 'onConfirm=', 'onClick=', 'confirmed disband action'],
    ['canonical-group-row.tsx', 'disbandGatewayGroupRoom(room,', 'disbandGatewayGroupRoom(otherRoom,', 'confirmed disband action'],
    ['canonical-group-row.tsx', '<ConfirmDialog', '<ConfirmDialog {...unknown}', 'confirmed disband action'],
    ['canonical-group-row.tsx', 'export function CanonicalGroupRow', 'function CanonicalGroupRow', 'row export is missing'],
    ['canonical-group-registry.tsx', 'export function bindGatewayGroupRoom', 'function bindGatewayGroupRoom', 'no supported native or legacy group row'],
  ])('rejects broken native wiring: %s %s', (file, before, after, error) => {
    const root = groupFixture({ ...rosterGroupFixture, [file]: rosterGroupFixture[file].replace(before, after) });
    expect(() => canonicalGroupEmbedPlan(root)).toThrow(error);
  });
  it('does not accept registry exports without the actual native roster and row', () => {
    const root = groupFixture({ 'canonical-group-registry.tsx': rosterGroupFixture['canonical-group-registry.tsx'] });
    expect(() => canonicalGroupEmbedPlan(root)).toThrow('missing roster-pane.tsx');
  });
  it('keeps native 0.22 rows and still adapts actionless legacy rows', () => {
    const root = groupFixture({ 'canonical-group-registry.tsx': nativeGroupSource });
    expect(canonicalGroupEmbedPlan(root)).toEqual({ layout: 'registry', edits: [] });
    write(root, groupDirectory + 'canonical-group-registry.tsx', `<Button key={room.key} onClick={() => onOpen(room.key, 'key')}>{room.name}</Button>`);
    const plan = canonicalGroupEmbedPlan(root);
    expect(plan.edits).toHaveLength(1);
    expect(plan.edits[0].source).toContain('CanonicalGroupActions');
  });
});

describe('Hermes model picker catalog restriction', () => {
  const picker = input => `type ModelPickerDialogProps = {
  contentClassName?: string
}
export function ModelPickerDialog({
  contentClassName
}: ModelPickerDialogProps) {
${input === 'rows' ? '  const rows = usePickerUsage(modelOptions.data?.providers, { open })' : ''}
  const providers = withCustomModels(${input} ?? [], customModels)
  return <>
            <ModelResults
              offerCustom={slugEntry}
            />
          <Button className="mr-auto" onClick={enterSlug} variant="ghost">
            {copy.addCustomModelAction}
          </Button>
  </>
}
function ModelResults({
  offerCustom,
  search
}: {
  offerCustom: boolean
  search: string
}) {
  const customSlug = offerCustom || !hasMatches ? customModelCandidate(search, configured) : null
}`;

  it.each(['modelOptions.data?.providers', 'rows'])('preserves %s with and without custom models, including retries', input => {
    const source = picker(input);
    const result = modelPickerEmbedSource(source.replaceAll('\n', '\r\n'));
    expect(result).toContain(`const providers = allowCustomModels\n    ? withCustomModels(${input} ?? [], customModels)\n    : ${input} ?? []`);
    if (input === 'rows') expect(result).toContain('const rows = usePickerUsage(modelOptions.data?.providers, { open })');
    expect(result).toContain('allowCustomModels = true');
    expect(result).toContain('allowCustomModels && <Button');
    expect(result).toContain('const customSlug = allowCustomModels &&');
    expect(modelPickerEmbedSource(result)).toBe(result);
  });

  it('refuses unknown or ambiguous provider inputs before publication', () => {
    expect(() => modelPickerEmbedSource(picker('future.rows'))).toThrow('custom model picker changed');
    expect(() => modelPickerEmbedSource(picker('rows') + picker('modelOptions.data?.providers'))).toThrow('custom model picker changed');
  });
});

describe('Hermes renderer release isolation', () => {
  it('builds a checked candidate independently of the active pin and refuses output outside its staging folder', () => {
    const root = fixture(), appRoot = path.join(root, 'oxlyc');
    const request = path.join(appRoot, '.generated/.hermes-update-test/request.json');
    const release = { version: '0.22.2', sha: 'b'.repeat(40) };
    write(appRoot, 'hermes-desktop.json', JSON.stringify({ version: '0.22.1', sha: 'a'.repeat(40) }));
    write(root, path.relative(root, request), JSON.stringify({ ...release, output: path.join(path.dirname(request), 'hermes-desktop') }));
    expect(candidateHermesDesktopSource(appRoot, request).manifest).toEqual(release);
    expect(selectedHermesDesktopSource(appRoot).manifest.version).toBe('0.22.1');
    write(root, path.relative(root, request), JSON.stringify({ ...release, output: path.join(appRoot, '.generated/hermes-desktop') }));
    expect(() => candidateHermesDesktopSource(appRoot, request)).toThrow('candidate request');
  });
  it('uses the official model picker and confirmation exports without copying their implementations', () => {
    const root = fixture();
    write(root, 'src/components/model-picker.tsx', 'export function ModelPickerDialog() {}');
    write(root, 'src/lib/guarded-model-switch.ts', 'export async function surfaceModelSwitchConfirm() {}');
    expect(modelPickerEntry(root)).toContain("from '@/components/model-picker'");
    expect(modelPickerEntry(root)).toContain("from '@/lib/guarded-model-switch'");
  });
  it('accepts equivalent exported functions, arrow components and named exports', () => {
    const root = fixture();
    write(root, 'src/app/capabilities/index.tsx', 'const View = () => null; export { View as CapabilitiesView };');
    write(root, 'src/components/model-picker.tsx', 'export const ModelPickerDialog = (props) => null;');
    write(root, 'src/lib/guarded-model-switch.ts', 'async function confirm() {}\nexport { confirm as surfaceModelSwitchConfirm };');
    expect(capabilitiesEntry(root)).toContain('CapabilitiesView');
    expect(modelPickerEntry(root)).toContain('surfaceModelSwitchConfirm');
  });
  it('does not mistake comments, strings, types or default-only exports for named public APIs', () => {
    const root = fixture();
    for (const source of [
      '// export function CapabilitiesView() {}',
      'const example = "export function CapabilitiesView() {}";',
      'export type CapabilitiesView = () => void;',
      'export default function CapabilitiesView() {}',
    ]) {
      write(root, 'src/app/capabilities/index.tsx', source);
      expect(() => capabilitiesEntry(root)).toThrow('no supported');
    }
  });
  it('rejects an incompatible future picker before publication and keeps the current renderer intact', () => {
    const root = fixture();
    renderer(path.join(root, 'hermes-desktop'), 'working');
    write(root, 'src/components/model-picker.tsx', 'export function RenamedPicker() {}');
    expect(() => modelPickerEntry(root)).toThrow('model picker API changed');
    expect(fs.existsSync(path.join(root, 'hermes-desktop/assets/working.js'))).toBe(true);
  });
  it('keeps the pinned renderer source after the runtime marker moves to an unknown layout', () => {
    const root = fixture();
    const sha = 'a'.repeat(40);
    write(root, 'oxlyc/hermes-desktop.json', JSON.stringify({ sha, version: '0.22.0' }));
    const before = selectedHermesDesktopSource(path.join(root, 'oxlyc'));
    write(root, '.runtime/hermes-venv/.oxlyc-hermes-runtime-update.json', JSON.stringify({ sha: 'b'.repeat(40) }));
    const after = selectedHermesDesktopSource(path.join(root, 'oxlyc'));
    expect(after).toEqual(before);
    expect(after.sourceRoot).toBe(path.join(root, '.runtime/hermes-desktop-sources', sha));
  });

  it.each([['skills', 'SkillsView'], ['capabilities', 'CapabilitiesView']])('supports the upstream %s layout', (module, component) => {
    const root = fixture();
    write(root, 'src/app/' + module + '/index.tsx', 'export function ' + component + '() {}');
    expect(capabilitiesEntry(root)).toContain(component + ' as HermesCapabilitiesView');
  });

  it('rejects a missing or renamed export with an actionable error', () => {
    const root = fixture();
    write(root, 'src/app/capabilities/index.tsx', 'export function UnknownView() {}');
    expect(() => capabilitiesEntry(root)).toThrow('Update the Dopi embed adapter');
  });

  it('retains the old renderer when a build produces no executable entry', () => {
    const root = fixture();
    const output = path.join(root, 'hermes-desktop');
    const staging = path.join(root, '.hermes-desktop-build-test');
    renderer(output, 'working');
    write(staging, 'index.html', '<script src="./assets/missing.js"></script>');
    expect(() => publishHermesDesktop(output, staging)).toThrow('incomplete');
    expect(fs.readFileSync(path.join(output, 'assets/working.js'), 'utf8')).toBe('export {};');
  });

  it('builds the candidate directly in its private transaction without moving the Vite output directory', () => {
    const root = fixture(), output = path.join(root, 'hermes-desktop');
    const candidate = path.join(root, '.hermes-update-test', 'hermes-desktop');
    renderer(output, 'old');
    buildHermesDesktopOutput(candidate, { candidate: true }, directory => {
      expect(directory).toBe(candidate);
      renderer(directory, 'new');
    });
    expect(fs.readFileSync(path.join(candidate, 'index.html'), 'utf8')).toContain('assets/new.js');
    expect(fs.readFileSync(path.join(output, 'index.html'), 'utf8')).toContain('assets/old.js');
  });

  it.each([true, false])('rejects incomplete output while retaining the active renderer (candidate=%s)', candidate => {
    const root = fixture(), active = path.join(root, 'hermes-desktop');
    const output = candidate ? path.join(root, '.hermes-update-test', 'hermes-desktop') : active;
    renderer(active, 'old');
    expect(() => buildHermesDesktopOutput(output, { candidate }, directory => {
      write(directory, 'index.html', '<script src="./assets/missing.js"></script>');
    })).toThrow('incomplete');
    expect(fs.readFileSync(path.join(active, 'index.html'), 'utf8')).toContain('assets/old.js');
  });

  it('publishes a complete renderer and removes obsolete assets', () => {
    const root = fixture();
    const output = path.join(root, 'hermes-desktop');
    const staging = path.join(root, '.hermes-desktop-build-test');
    renderer(output, 'old');
    renderer(staging, 'new');
    publishHermesDesktop(output, staging);
    expect(fs.existsSync(path.join(output, 'assets/new.js'))).toBe(true);
    expect(fs.existsSync(path.join(output, 'assets/old.js'))).toBe(false);
    expect(fs.readdirSync(root)).toEqual(['hermes-desktop']);
  });
  it.skipIf(process.platform !== 'win32')('publishes through a held Windows directory without removing chunks used by open pages', () => {
    const root = fixture(), output = path.join(root, 'hermes-desktop'), staging = path.join(root, '.hermes-desktop-build-test');
    renderer(output, 'old'); renderer(staging, 'new');
    publishHermesDesktop(output, staging, (from, to) => {
      if (from === output) throw Object.assign(new Error('directory held open'), { code: 'EPERM' });
      fs.renameSync(from, to);
    });
    expect(fs.existsSync(path.join(output, 'assets/old.js'))).toBe(true);
    expect(fs.existsSync(path.join(output, 'assets/new.js'))).toBe(true);
    expect(fs.readFileSync(path.join(output, 'index.html'), 'utf8')).toContain('assets/new.js');
  });

  it.skipIf(process.platform !== 'win32').each([true, false])('publishes a completed copy when Windows holds the Vite output (previous=%s)', previous => {
    const root = fixture(), output = path.join(root, 'hermes-desktop'), staging = path.join(root, '.hermes-desktop-build-test');
    if (previous) renderer(output, 'old');
    renderer(staging, 'new');
    publishHermesDesktop(output, staging, (from, to) => {
      if (from === staging) throw Object.assign(new Error('Vite directory held'), { code: 'EPERM' });
      fs.renameSync(from, to);
    });
    expect(fs.readFileSync(path.join(output, 'index.html'), 'utf8')).toContain('assets/new.js');
    expect(fs.existsSync(path.join(output, 'assets/new.js'))).toBe(true);
  });

  it.skipIf(process.platform !== 'win32').each([true, false])('retains the previous state when both directory swaps fail (previous=%s)', previous => {
    const root = fixture(), output = path.join(root, 'hermes-desktop'), staging = path.join(root, '.hermes-desktop-build-test');
    if (previous) renderer(output, 'old');
    renderer(staging, 'new');
    expect(() => publishHermesDesktop(output, staging, (from, to) => {
      if (path.basename(from).startsWith('.hermes-desktop-build-')) throw Object.assign(new Error('sharing violation'), { code: 'EPERM' });
      fs.renameSync(from, to);
    })).toThrow('sharing violation');
    if (previous) expect(fs.readFileSync(path.join(output, 'index.html'), 'utf8')).toContain('assets/old.js');
    else expect(fs.existsSync(output)).toBe(false);
    expect(fs.existsSync(path.join(output, 'assets/new.js'))).toBe(false);
    expect(fs.readdirSync(root).sort()).toEqual(previous ? [path.basename(staging), 'hermes-desktop'] : [path.basename(staging)]);
  });
});

it.skipIf(process.platform !== 'win32')('keeps the previous entry and build stamp when Windows refuses the final entry swap', () => {
  const root = fixture(), output = path.join(root, 'hermes-desktop'), staging = path.join(root, '.hermes-desktop-build-test');
  renderer(output, 'old'); renderer(staging, 'new');
  write(output, 'oxlyc-build.json', '{"version":"old"}');
  write(staging, 'oxlyc-build.json', '{"version":"new"}');
  const oldEntry = fs.readFileSync(path.join(output, 'index.html'), 'utf8');
  expect(() => publishHermesDesktop(output, staging, () => { throw Object.assign(new Error('held open'), { code: 'EPERM' }); })).toThrow('held open');
  expect(fs.readFileSync(path.join(output, 'index.html'), 'utf8')).toBe(oldEntry);
  expect(fs.readFileSync(path.join(output, 'oxlyc-build.json'), 'utf8')).toBe('{"version":"old"}');
  expect(fs.existsSync(path.join(output, 'assets/old.js'))).toBe(true);
  expect(fs.readdirSync(output).some(name => name.startsWith('.index-'))).toBe(false);
});
