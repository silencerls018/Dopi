import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createHash, randomUUID } from 'node:crypto';
import { parse } from 'yaml';
import { afterEach, expect, it, vi } from 'vitest';
import { CREW_SAFETY_MARKER, crewWorkflowSafetyConfig, migrateCrewWorkflowSafety } from './crewWorkflowSafetyMigration';

const roots: string[] = [];
afterEach(() => { roots.splice(0).forEach(root => fs.rmSync(root, { recursive: true, force: true })); });
const hash = (value: string) => createHash('sha256').update(value.replace(/\r\n/g, '\n')).digest('hex');
function fixture() {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'crew-safety-')); roots.push(root);
  const home = path.join(root, 'home'), source = path.join(root, 'bundle/profiles');
  const skill = 'skills/acting-direction/SKILL.md', script = 'skills/acting-direction/scripts/verify_dialogue.py';
  fs.mkdirSync(path.join(home, path.dirname(script)), { recursive: true });
  fs.mkdirSync(path.join(source, 'gaffer', path.dirname(skill)), { recursive: true });
  fs.writeFileSync(path.join(home, skill), '创作规则\r\n旧维护流程');
  fs.writeFileSync(path.join(home, script), 'old script');
  fs.writeFileSync(path.join(source, 'gaffer', skill), '创作规则\n新协作边界');
  fs.writeFileSync(path.join(home, 'config.yaml'), 'model:\n  default: private-model\nskills:\n  external_dirs: [shared]\nplugins:\n  enabled: [oxlyc-project-scope]\n');
  fs.writeFileSync(path.join(home, 'state.db'), 'untouched history');
  fs.writeFileSync(path.join(home, 'drafts.json'), 'untouched drafts');
  const manifest = path.join(source, '../crew-workflow-safety-migration.json');
  fs.writeFileSync(manifest, JSON.stringify([
    { profile: 'gaffer', path: skill, action: 'replace', previousSha256: [hash('创作规则\n旧维护流程')] },
    { profile: 'gaffer', path: script, action: 'retire', previousSha256: [hash('old script')] },
  ]));
  return { root, home, source, skill, script, manifest };
}
it('backs up audited rules/scripts, preserves data and settings, and runs only once', () => {
  const f = fixture();
  const original = fs.readFileSync(path.join(f.home, 'config.yaml'), 'utf8');
  migrateCrewWorkflowSafety(f.source, 'gaffer', f.home);
  const marker = JSON.parse(fs.readFileSync(path.join(f.home, CREW_SAFETY_MARKER), 'utf8'));
  expect(fs.readFileSync(path.join(marker.backup, f.skill), 'utf8')).toBe('创作规则\r\n旧维护流程');
  expect(fs.readFileSync(path.join(marker.backup, f.script), 'utf8')).toBe('old script');
  expect(fs.existsSync(path.join(f.home, f.script))).toBe(false);
  expect(fs.readFileSync(path.join(f.home, 'state.db'), 'utf8')).toBe('untouched history');
  expect(fs.readFileSync(path.join(f.home, 'drafts.json'), 'utf8')).toBe('untouched drafts');
  expect(fs.readFileSync(path.join(f.home, 'config.yaml'), 'utf8')).toBe(original);
  fs.appendFileSync(path.join(f.home, f.skill), '\nnew preference');
  migrateCrewWorkflowSafety(f.source, 'gaffer', f.home);
  expect(fs.readFileSync(path.join(f.home, f.skill), 'utf8')).toContain('new preference');
});
it('preserves unrecognized custom edits and reports them in the migration receipt', () => {
  const f = fixture(); fs.appendFileSync(path.join(f.home, f.skill), '\nuser edit');
  fs.appendFileSync(path.join(f.home, f.script), '\nuser edit');
  migrateCrewWorkflowSafety(f.source, 'gaffer', f.home);
  const marker = JSON.parse(fs.readFileSync(path.join(f.home, CREW_SAFETY_MARKER), 'utf8'));
  expect(marker.preserved).toEqual([f.skill, f.script]);
  expect(fs.readFileSync(path.join(f.home, f.script), 'utf8')).toContain('user edit');
});
it('rejects bad manifests and invalid YAML before any changes', () => {
  const f = fixture(); fs.writeFileSync(f.manifest, JSON.stringify([{ profile: 'gaffer', path: '../state.db', action: 'retire', previousSha256: [] }]));
  expect(() => migrateCrewWorkflowSafety(f.source, 'gaffer', f.home)).toThrow('Invalid crew repair entry');
  expect(fs.readFileSync(path.join(f.home, 'state.db'), 'utf8')).toBe('untouched history');
  expect(() => crewWorkflowSafetyConfig('skills: [oops')).toThrow('Invalid crew profile');
});
it('uses only native configuration for project profiles without copying shared skills', () => {
  const f = fixture();
  const custom = 'skills: {write_approval: false}\nplugins: {isolation: in_process}\nagent: {disabled_toolsets: browser}\n';
  fs.writeFileSync(path.join(f.home, 'config.yaml'), custom);
  migrateCrewWorkflowSafety(undefined, 'gaffer', f.home);
  expect(fs.readFileSync(path.join(f.home, f.skill), 'utf8')).toContain('旧维护流程');
  expect(fs.readFileSync(path.join(f.home, 'config.yaml'), 'utf8')).toBe(custom);
});

const legacyConfig = [
  'model: user-edit', 'agent:', '  max_turns: 10', '  disabled_toolsets: [code_execution]',
  'auxiliary:', '  background_review:', '    enabled: false',
  'plugins: {isolation: host}', 'skills: {write_approval: true}', '',
].join('\n');
function legacyFixture() {
  const f = fixture();
  const config = path.join(f.home, 'config.yaml');
  const original = fs.readFileSync(config, 'utf8');
  const id = randomUUID();
  const folder = path.join(f.home, 'backups', 'crew-workflow-safety', id);
  fs.mkdirSync(folder, { recursive: true });
  fs.writeFileSync(path.join(folder, 'config.yaml'), original);
  const receipt = path.join(f.home, '.oxlyc-crew-workflow-safety-v3.json');
  fs.writeFileSync(receipt, JSON.stringify({ updated: ['config.yaml'], backup: `/before-rename/backups/crew-workflow-safety/${id}` }));
  fs.writeFileSync(config, legacyConfig);
  return { ...f, config, receipt, folder, marker: path.join(f.home, CREW_SAFETY_MARKER) };
}

it.each(['gaffer', 'film-director', 'cinematographer', 'production-designer'])(
  'restores native tools and review only for proven v3 overrides in %s after rename', profile => {
    const f = legacyFixture();
    migrateCrewWorkflowSafety(f.source, profile, f.home);
    expect(parse(fs.readFileSync(f.config, 'utf8'))).toEqual({
      model: 'user-edit', agent: { max_turns: 10 }, plugins: { isolation: 'host' }, skills: { write_approval: true },
    });
    const receipt = JSON.parse(fs.readFileSync(f.marker, 'utf8'));
    expect(receipt.updated).toEqual(['config.yaml']);
    expect(fs.readFileSync(path.join(receipt.backup, 'config.yaml'), 'utf8')).toBe(legacyConfig);
    expect(fs.readFileSync(path.join(f.home, f.skill), 'utf8')).toContain('旧维护流程');
    expect(fs.existsSync(path.join(f.home, f.script))).toBe(true);
    fs.writeFileSync(f.config, legacyConfig);
    migrateCrewWorkflowSafety(f.source, profile, f.home);
    expect(fs.readFileSync(f.config, 'utf8')).toBe(legacyConfig);
    const defaults = parse(fs.readFileSync(path.resolve('resources/film-crew-profiles-v2/profiles', profile, 'config.yaml'), 'utf8'));
    expect(defaults.agent?.disabled_toolsets).toBeUndefined();
    expect(defaults.auxiliary?.background_review?.enabled).toBeUndefined();
  });

it.each(['browser', "['browser', 'web']", ['browser', 'web'] as string[]].map(value => ({ value })))(
  'restores an unchanged native toolset selection in its original format ($value)', ({ value }) => {
    const original = { agent: { disabled_toolsets: value }, auxiliary: { background_review: { enabled: true } } };
    const disabled = value === 'browser' ? ['browser'] : ['browser', 'web'];
    const current = legacyConfig.replace('[code_execution]', JSON.stringify([...disabled, 'code_execution']));
    expect(parse(crewWorkflowSafetyConfig(current, JSON.stringify(original)))).toMatchObject(original);
  });

it('keeps user opt-outs both before and after the old migration', () => {
  expect(crewWorkflowSafetyConfig(legacyConfig, legacyConfig)).toBe(legacyConfig);
  const changed = legacyConfig.replace('[code_execution]', '[code_execution, browser]').replace('enabled: false', 'enabled: true');
  expect(crewWorkflowSafetyConfig(changed, 'model: old')).toBe(changed);
  expect(crewWorkflowSafetyConfig(legacyConfig, 'agent: {disabled_toolsets: code_execution}')).toContain('code_execution');
});

it.each(['missing backup', 'missing receipt', 'corrupt receipt', 'foreign path', 'missing update'])(
  'leaves configuration untouched when v3 provenance is uncertain (%s)', reason => {
    const f = legacyFixture();
    if (reason === 'missing backup') fs.unlinkSync(path.join(f.folder, 'config.yaml'));
    if (reason === 'missing receipt') fs.unlinkSync(f.receipt);
    if (reason === 'corrupt receipt') fs.writeFileSync(f.receipt, '{');
    if (reason === 'foreign path') fs.writeFileSync(f.receipt, JSON.stringify({ updated: ['config.yaml'], backup: f.home }));
    if (reason === 'missing update') fs.writeFileSync(f.receipt, JSON.stringify({ updated: [], backup: f.folder }));
    migrateCrewWorkflowSafety(undefined, 'gaffer', f.home);
    expect(fs.readFileSync(f.config, 'utf8')).toBe(legacyConfig);
  });

it('rolls the config back if publishing the upgrade receipt fails, then retries safely', () => {
  const f = legacyFixture();
  const rename = fs.renameSync;
  const spy = vi.spyOn(fs, 'renameSync').mockImplementation((from, to) => {
    if (to === f.marker) throw new Error('simulated marker error');
    rename(from, to);
  });
  try {
    expect(() => migrateCrewWorkflowSafety(undefined, 'gaffer', f.home)).toThrow('simulated marker error');
  } finally { spy.mockRestore(); }
  expect(fs.readFileSync(f.config, 'utf8')).toBe(legacyConfig);
  expect(fs.existsSync(f.marker)).toBe(false);
  migrateCrewWorkflowSafety(undefined, 'gaffer', f.home);
  expect(parse(fs.readFileSync(f.config, 'utf8')).agent.disabled_toolsets).toBeUndefined();
});
