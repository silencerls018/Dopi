import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createHash } from 'node:crypto';
import { parse } from 'yaml';
import { afterEach, expect, it } from 'vitest';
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
  migrateCrewWorkflowSafety(f.source, 'gaffer', f.home);
  const marker = JSON.parse(fs.readFileSync(path.join(f.home, CREW_SAFETY_MARKER), 'utf8'));
  expect(fs.readFileSync(path.join(marker.backup, f.skill), 'utf8')).toBe('创作规则\r\n旧维护流程');
  expect(fs.readFileSync(path.join(marker.backup, f.script), 'utf8')).toBe('old script');
  expect(fs.existsSync(path.join(f.home, f.script))).toBe(false);
  expect(fs.readFileSync(path.join(f.home, 'state.db'), 'utf8')).toBe('untouched history');
  expect(fs.readFileSync(path.join(f.home, 'drafts.json'), 'utf8')).toBe('untouched drafts');
  const config = parse(fs.readFileSync(path.join(f.home, 'config.yaml'), 'utf8'));
  expect(config).toMatchObject({ model: { default: 'private-model' }, skills: { external_dirs: ['shared'], write_approval: true },
    plugins: { enabled: ['oxlyc-project-scope'], isolation: 'host' }, auxiliary: { background_review: { enabled: false } }, agent: { disabled_toolsets: ['code_execution'] } });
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
  const f = fixture(); migrateCrewWorkflowSafety(undefined, 'gaffer', f.home);
  expect(fs.readFileSync(path.join(f.home, f.skill), 'utf8')).toContain('旧维护流程');
  expect(parse(fs.readFileSync(path.join(f.home, 'config.yaml'), 'utf8')).skills.write_approval).toBe(true);
});
it('preserves native scalar and quoted-list disabled toolsets', () => {
  for (const value of ['browser', '"[\'browser\', \'web\']"']) {
    const config = parse(crewWorkflowSafetyConfig(`agent:\n  disabled_toolsets: ${value}\n`));
    expect(config.agent.disabled_toolsets).toEqual(value === 'browser'
      ? ['browser', 'code_execution'] : ['browser', 'web', 'code_execution']);
  }
});
