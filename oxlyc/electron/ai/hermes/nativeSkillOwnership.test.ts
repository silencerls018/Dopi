import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { parse } from 'yaml';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { releaseNativeSkillOwnership } from './nativeSkillOwnership';

let root: string, home: string, source: string;
const markerText = 'Bundled skills are referenced via skills.external_dirs (oxlyc).\n';
beforeEach(() => {
  root = fs.mkdtempSync(path.join(os.tmpdir(), 'native-skill-ownership-'));
  home = path.join(root, 'hermes/profiles/film-director');
  source = path.join(root, 'hermes-agent-sources', 'a'.repeat(40));
  fs.mkdirSync(home, { recursive: true });
});
afterEach(() => { vi.restoreAllMocks(); fs.rmSync(root, { recursive: true, force: true }); });
function write(name: string, content: string): void {
  const file = path.join(home, name); fs.mkdirSync(path.dirname(file), { recursive: true }); fs.writeFileSync(file, content);
}

describe('Hermes owns its native skills', () => {
  it('retires only the old app overrides with a backup and preserves native files and unrelated loading settings', () => {
    const oldSource = path.join(root, 'hermes-agent-sources', 'b'.repeat(40), 'skills');
    const before = `skills:\n  external_dirs: ${JSON.stringify([path.join(source, 'skills'), oldSource, '/user/skills'])}\n  auto_load: [native-skill, user-skill, film-directing]\n  disabled: [user-disabled]\nmodel:\n  default: keep\n`;
    write('.no-bundled-skills', markerText); write('config.yaml', before);
    write('skills/native-skill/SKILL.md', '# User-edited native skill');
    write('skills/native-skill/references/custom.md', '# User reference');
    releaseNativeSkillOwnership(home, source);
    expect(fs.existsSync(path.join(home, '.no-bundled-skills'))).toBe(false);
    expect(parse(fs.readFileSync(path.join(home, 'config.yaml'), 'utf8'))).toEqual({ skills: { external_dirs: ['/user/skills'], auto_load: ['native-skill', 'user-skill', 'film-directing'], disabled: ['user-disabled'] }, model: { default: 'keep' } });
    expect(fs.readFileSync(path.join(home, 'skills/native-skill/SKILL.md'), 'utf8')).toBe('# User-edited native skill');
    expect(fs.readFileSync(path.join(home, 'skills/native-skill/references/custom.md'), 'utf8')).toBe('# User reference');
    const backupRoot = path.join(home, 'backups/native-skill-adapter-retirement');
    const backup = path.join(backupRoot, fs.readdirSync(backupRoot)[0]);
    expect(fs.readFileSync(path.join(backup, 'config.yaml'), 'utf8')).toBe(before);
    expect(fs.readFileSync(path.join(backup, '.no-bundled-skills'), 'utf8')).toBe(markerText);
    const after = fs.readFileSync(path.join(home, 'config.yaml'), 'utf8');
    releaseNativeSkillOwnership(home, source);
    expect(fs.readFileSync(path.join(home, 'config.yaml'), 'utf8')).toBe(after);
    expect(fs.readdirSync(backupRoot)).toHaveLength(1);
  });

  it('leaves a user-authored native opt-out marker and settings untouched', () => {
    write('.no-bundled-skills', '# My choice\n');
    const before = `skills:\n  external_dirs: ${JSON.stringify([path.join(source, 'skills')])}\n`;
    write('config.yaml', before);
    releaseNativeSkillOwnership(home, source);
    expect(fs.readFileSync(path.join(home, '.no-bundled-skills'), 'utf8')).toBe('# My choice\n');
    expect(fs.readFileSync(path.join(home, 'config.yaml'), 'utf8')).toBe(before);
    expect(fs.existsSync(path.join(home, 'backups'))).toBe(false);
  });

  it('does not take ownership of a fresh profile or unresolved legacy source', () => {
    releaseNativeSkillOwnership(home, source);
    expect(fs.readdirSync(home)).toEqual([]);
    write('.no-bundled-skills', markerText);
    releaseNativeSkillOwnership(home, '');
    expect(fs.readFileSync(path.join(home, '.no-bundled-skills'), 'utf8')).toBe(markerText);
  });

  it('rolls back settings if retiring the marker fails', () => {
    const before = `skills:\n  external_dirs: ${JSON.stringify([path.join(source, 'skills')])}\n  auto_load: [native-skill]\n`;
    write('.no-bundled-skills', markerText); write('config.yaml', before);
    const nativeRemove = fs.rmSync;
    vi.spyOn(fs, 'rmSync').mockImplementation((target, options) => {
      if (String(target) === path.join(home, '.no-bundled-skills')) throw new Error('permission denied');
      nativeRemove(target, options);
    });
    expect(() => releaseNativeSkillOwnership(home, source)).toThrow('撤除失败');
    expect(fs.readFileSync(path.join(home, 'config.yaml'), 'utf8')).toBe(before);
    expect(fs.readFileSync(path.join(home, '.no-bundled-skills'), 'utf8')).toBe(markerText);
  });
});
