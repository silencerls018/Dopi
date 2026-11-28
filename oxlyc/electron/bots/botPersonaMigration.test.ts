import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createHash } from 'node:crypto';
import { afterEach, expect, it } from 'vitest';
import { migrateBotPersona } from './botPersonaMigration';
const roots: string[] = [];
afterEach(() => roots.splice(0).forEach(root => fs.rmSync(root, { recursive: true, force: true })));
function fixture() {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'persona-migration-')); roots.push(root);
  const home = path.join(root, 'profile'), resources = path.join(root, 'resources');
  fs.mkdirSync(home); fs.mkdirSync(resources);
  fs.writeFileSync(path.join(home, 'config.yaml'), 'model:\n  default: keep-model\nskills:\n  always_load:\n    - entry\n');
  fs.writeFileSync(path.join(home, 'SOUL.md'), '# Old\r\n');
  fs.writeFileSync(path.join(home, 'memory.txt'), 'keep memory');
  fs.writeFileSync(path.join(resources, 'new.md'), '# New\n');
  fs.writeFileSync(path.join(resources, 'bot-persona-migration.json'), JSON.stringify([{ profile: 'test', target: 'SOUL.md', source: 'new.md', previousSha256: createHash('sha256').update('# Old').digest('hex') }]));
  return { home, resources };
}
it('backs up known defaults, converts the actual Hermes loading key, and is idempotent', () => {
  const {home,resources}=fixture();
  expect(migrateBotPersona('test',home,resources)).toEqual(['config.yaml','SOUL.md']);
  expect(fs.readFileSync(path.join(home,'backups/persona-skills-v1/SOUL.md'),'utf8')).toBe('# Old\r\n');
  expect(fs.readFileSync(path.join(home,'config.yaml'),'utf8')).toContain('auto_load:');
  expect(fs.readFileSync(path.join(home,'config.yaml'),'utf8')).toContain('keep-model');
  expect(fs.readFileSync(path.join(home,'memory.txt'),'utf8')).toBe('keep memory');
  expect(migrateBotPersona('test',home,resources)).toEqual([]);
});
it('preserves customized identity and an explicitly empty native loading list', () => {
  const {home,resources}=fixture();
  fs.writeFileSync(path.join(home,'SOUL.md'),'# My edits');
  fs.writeFileSync(path.join(home,'config.yaml'),'skills:\n  always_load: [entry]\n  auto_load: []\n');
  migrateBotPersona('test',home,resources);
  expect(fs.readFileSync(path.join(home,'SOUL.md'),'utf8')).toBe('# My edits');
  expect(fs.readFileSync(path.join(home,'config.yaml'),'utf8')).toContain('auto_load: []');
  expect(migrateBotPersona('test',path.join(home,'deleted-profile'),resources)).toEqual([]);
});
it('keeps workflow-bearing identity when a customized entry cannot load the migrated instructions', () => {
  const {home,resources}=fixture();
  const manifest=path.join(resources,'bot-persona-migration.json');
  const rows=JSON.parse(fs.readFileSync(manifest,'utf8')); rows[0].profile='blender-u5927-u5e08';
  fs.writeFileSync(manifest,JSON.stringify(rows));
  fs.mkdirSync(path.join(home,'skills/blender-core'),{recursive:true});
  fs.writeFileSync(path.join(home,'skills/blender-core/SKILL.md'),'# Custom workflow');
  migrateBotPersona('blender-u5927-u5e08',home,resources);
  expect(fs.readFileSync(path.join(home,'SOUL.md'),'utf8')).toBe('# Old\r\n');
});
it('keeps project skills external and rejects paths outside the profile before writing', () => {
  const {home,resources}=fixture();
  const manifest=path.join(resources,'bot-persona-migration.json');
  fs.writeFileSync(manifest,JSON.stringify([{profile:'test',target:'skills/entry/references/host.md',source:'new.md',previousSha256:null}]));
  migrateBotPersona('test',home,resources);
  expect(fs.existsSync(path.join(home,'skills'))).toBe(false);
  fs.writeFileSync(manifest,JSON.stringify([{profile:'test',target:'../outside',source:'new.md',previousSha256:null}]));
  expect(()=>migrateBotPersona('test',home,resources)).toThrow('Invalid persona migration target');
});
