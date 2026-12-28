import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { parse } from 'yaml';
import { restoreBundledRoleDefaults, hasBundledRoleDefaults } from './roleDefaults';
import { provisionFilmCrewProfiles } from './filmCrewProvision';
import { provisionStoryboardRole } from './storyboardRole';
import { roleProfileHome } from '../ai/hermes/roleProfileSync';
import { RETIRED_ART_REFERENCES } from './retiredArtReferences';

let root: string;
let homeDir: string;
const resourcesDir = path.resolve('resources');
beforeEach(() => {
  root = fs.mkdtempSync(path.join(os.tmpdir(), 'oxlyc-role-defaults-'));
  homeDir = path.join(root, 'hermes');
  process.env.HERMES_HOME = homeDir;
});
afterEach(() => {
  delete process.env.HERMES_HOME;
  vi.restoreAllMocks();
  fs.rmSync(root, { recursive: true, force: true });
});
const options = () => ({ homeDir, resourcesDir });
function write(file: string, content: string): void {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, content);
}
function tree(dir: string): Record<string, string> {
  if (!fs.existsSync(dir)) return {};
  return Object.fromEntries(fs.readdirSync(dir, { withFileTypes: true }).flatMap(entry => {
    const file = path.join(dir, entry.name);
    if (entry.isDirectory()) return Object.entries(tree(file)).map(([name, value]) => [`${entry.name}/${name}`, value]);
    return [[entry.name, fs.readFileSync(file).toString('base64')]];
  }));
}

describe('explicit bundled role restoration', () => {
  it('does not resurrect retired art references on restore or subsequent provisioning', () => {
    expect(provisionFilmCrewProfiles({ sourceDir: path.join(resourcesDir, 'film-crew-profiles-v2/profiles'), homeDir })).toBe(5);
    const profileHome = path.join(homeDir, 'profiles/production-designer');
    const rel = 'skills/production-design/references';
    for (const name of RETIRED_ART_REFERENCES) write(path.join(profileHome, rel, name), `legacy ${name}`);
    write(path.join(profileHome, 'state.db'), 'keep history');
    write(path.join(profileHome, 'memories/MEMORY.md'), 'keep memory');
    const result = restoreBundledRoleDefaults('production-designer', { resourcesDir, profileHome });
    for (const name of RETIRED_ART_REFERENCES) {
      expect(fs.existsSync(path.join(profileHome, rel, name))).toBe(false);
      expect(fs.readFileSync(path.join(result.backupPath, rel, name), 'utf8')).toBe(`legacy ${name}`);
    }
    expect(tree(path.join(profileHome, 'skills/production-design'))).toEqual(tree(path.join(resourcesDir, 'film-crew-profiles-v2/profiles/production-designer/skills/production-design')));
    expect(provisionFilmCrewProfiles({ sourceDir: path.join(resourcesDir, 'film-crew-profiles-v2/profiles'), homeDir })).toBe(5);
    restoreBundledRoleDefaults('production-designer', { resourcesDir, profileHome });
    for (const name of RETIRED_ART_REFERENCES) expect(fs.existsSync(path.join(profileHome, rel, name))).toBe(false);
    expect(fs.readFileSync(path.join(profileHome, 'state.db'), 'utf8')).toBe('keep history');
    expect(fs.readFileSync(path.join(profileHome, 'memories/MEMORY.md'), 'utf8')).toBe('keep memory');
  });
  it.each([
    ['oxlyc', 'bot-personas', 'oxlyc.md', ''],
    ['blender-u5927-u5e08', 'blender-bot', 'SOUL.md', 'blender-core'],
    ['oxlyc-bot-jubao', 'drama-bot', 'SOUL.md', 'short-drama'],
    ['oxlyc-bot-jingzai', 'visual-director-bot', 'SOUL.md', 'ai-visual-director'],
  ])('restores shipped %s defaults while preserving models, memories and committed work', (profile, resource, soulFile, skill) => {
    const profileHome = path.join(root, 'project', 'profiles', profile);
    write(path.join(profileHome, 'SOUL.md'), '# User edit');
    write(path.join(profileHome, 'config.yaml'), `model:\n  default: keep\nskills:\n  disabled: [${skill || 'private'}]\n`);
    write(path.join(profileHome, 'memories/MEMORY.md'), 'Keep memory');
    write(path.join(profileHome, 'state.db'), 'Keep history');
    if (skill) write(path.join(profileHome, 'skills', skill, 'SKILL.md'), '# Edited skill');
    if (profile === 'oxlyc-bot-jingzai') {
      write(path.join(profileHome, 'skills/ai-visual-director/state/lock-state.md'), 'Committed');
      write(path.join(profileHome, 'skills/ai-visual-director/projects/private/data.json'), 'Private work');
    }
    expect(hasBundledRoleDefaults(profile, options())).toBe(true);
    const result = restoreBundledRoleDefaults(profile, { resourcesDir, profileHome });
    // Restoration normalizes the final newline; a CRLF checkout must preserve
    // exactly the same persona content as an LF checkout.
    const normalized = (text: string) => text.replace(/\r\n/g, '\n');
    expect(normalized(fs.readFileSync(path.join(profileHome, 'SOUL.md'), 'utf8'))).toBe(normalized(fs.readFileSync(path.join(resourcesDir, resource, soulFile), 'utf8')));
    expect(fs.readFileSync(path.join(result.backupPath, 'SOUL.md'), 'utf8')).toBe('# User edit');
    const config = parse(fs.readFileSync(path.join(profileHome, 'config.yaml'), 'utf8'));
    expect(config.model.default).toBe('keep');
    if (skill) {
      expect(config.skills.auto_load).toContain(skill);
      expect(config.skills.disabled).not.toContain(skill);
      expect(fs.readFileSync(path.join(profileHome, 'skills', skill, 'SKILL.md'), 'utf8')).toBe(fs.readFileSync(path.join(resourcesDir, resource, 'skills', skill, 'SKILL.md'), 'utf8'));
    }
    expect(fs.readFileSync(path.join(profileHome, 'memories/MEMORY.md'), 'utf8')).toBe('Keep memory');
    expect(fs.readFileSync(path.join(profileHome, 'state.db'), 'utf8')).toBe('Keep history');
    if (profile === 'oxlyc-bot-jingzai') {
      expect(fs.readFileSync(path.join(profileHome, 'skills/ai-visual-director/state/lock-state.md'), 'utf8')).toBe('Committed');
      expect(fs.readFileSync(path.join(profileHome, 'skills/ai-visual-director/projects/private/data.json'), 'utf8')).toBe('Private work');
    }
  });

  it('ships the complete photography helpers on fresh installation and restoration', () => {
    provisionFilmCrewProfiles({ homeDir, sourceDir: path.join(resourcesDir, 'film-crew-profiles-v2/profiles') });
    const home = roleProfileHome('cinematographer', homeDir);
    const skill = path.join(home, 'skills/cinematography');
    expect(tree(skill)).toEqual(tree(path.join(resourcesDir, 'film-crew-profiles-v2/profiles/cinematographer/skills/cinematography')));
    expect(fs.existsSync(path.join(skill, 'scripts/precheck_cinematography_payload.py'))).toBe(true);
    write(path.join(skill, 'scripts/precheck_cinematography_payload.py'), '# Edited');
    restoreBundledRoleDefaults('cinematographer', options());
    expect(tree(skill)).toEqual(tree(path.join(resourcesDir, 'film-crew-profiles-v2/profiles/cinematographer/skills/cinematography')));
  });
  it('restores a project BOT profile without changing global roles or unrelated native skills', () => {
    const globalHome = roleProfileHome('director', homeDir);
    write(path.join(globalHome, 'SOUL.md'), '# Keep global persona');
    const profileHome = path.join(root, 'project', '.oxlyc', 'hermes-bots-native', 'profiles', 'film-director');
    write(path.join(profileHome, 'SOUL.md'), '# Edited project persona');
    write(path.join(profileHome, 'config.yaml'), 'model:\n  default: keep-project-model\n');
    write(path.join(profileHome, 'skills/film-directing/SKILL.md'), '# Edited project directing');
    write(path.join(profileHome, 'skills/native-example/SKILL.md'), '# Keep native');
    write(path.join(profileHome, 'state.db'), 'keep history');
    const result = restoreBundledRoleDefaults('director', { resourcesDir, profileHome });
    expect(fs.readFileSync(path.join(globalHome, 'SOUL.md'), 'utf8')).toBe('# Keep global persona');
    expect(fs.readFileSync(path.join(profileHome, 'skills/native-example/SKILL.md'), 'utf8')).toBe('# Keep native');
    expect(fs.readFileSync(path.join(profileHome, 'state.db'), 'utf8')).toBe('keep history');
    expect(parse(fs.readFileSync(path.join(profileHome, 'config.yaml'), 'utf8')).model.default).toBe('keep-project-model');
    expect(fs.readFileSync(path.join(result.backupPath, 'SOUL.md'), 'utf8')).toBe('# Edited project persona');
    expect(tree(path.join(profileHome, 'skills/film-directing'))).toEqual(tree(path.join(resourcesDir, 'film-crew-profiles-v2/profiles/film-director/skills/film-directing')));
  });
  it('restores the entire default skill tree with a recoverable backup, preserving unrelated profile data', () => {
    const home = roleProfileHome('director', homeDir);
    const skill = path.join(home, 'skills', 'film-directing');
    const config = 'model:\n  default: user-model\n  api_key: fixture-secret\nskills:\n  auto_load: [private-skill, native-skill]\n  external_dirs: [/user/skills]\nkanban:\n  auto_decompose: false\n';
    write(path.join(home, 'SOUL.md'), '# User persona\n');
    write(path.join(home, 'config.yaml'), config);
    write(path.join(skill, 'SKILL.md'), '# Edited directing\n');
    write(path.join(skill, 'references', 'user-note.md'), 'Extra private note');
    write(path.join(home, 'skills', 'private-skill', 'SKILL.md'), '# Private knowledge');
    for (const name of ['.env', 'state.db', 'memories/MEMORY.md']) write(path.join(home, name), `keep ${name}`);
    const result = restoreBundledRoleDefaults('director', options());
    expect(tree(skill)).toEqual(tree(path.join(resourcesDir, 'film-crew-profiles-v2/profiles/film-director/skills/film-directing')));
    expect(fs.readFileSync(path.join(result.backupPath, 'SOUL.md'), 'utf8')).toBe('# User persona\n');
    expect(fs.readFileSync(path.join(result.backupPath, 'config.yaml'), 'utf8')).toBe(config);
    expect(fs.readFileSync(path.join(result.backupPath, 'skills/film-directing/references/user-note.md'), 'utf8')).toBe('Extra private note');
    expect(parse(fs.readFileSync(path.join(home, 'config.yaml'), 'utf8'))).toEqual({ model: { default: 'user-model', api_key: 'fixture-secret' }, skills: { auto_load: ['private-skill', 'native-skill', 'film-directing'], external_dirs: ['/user/skills'] }, kanban: { auto_decompose: false } });
    expect(fs.readFileSync(path.join(home, 'skills/private-skill/SKILL.md'), 'utf8')).toBe('# Private knowledge');
    for (const name of ['.env', 'state.db', 'memories/MEMORY.md']) expect(fs.readFileSync(path.join(home, name), 'utf8')).toBe(`keep ${name}`);
  });

  // Give each role a fresh home, including its own first provisioning pass.
  it.each([
    ['director', 'film-directing'],
    ['screenwriter', 'screenwriting'],
    ['cinematographer', 'cinematography'],
    ['gaffer', 'acting-direction'],
    ['art-director', 'production-design'],
    ['storyboard-artist', 'cinematic-storyboard-design'],
  ])('keeps %s edits through normal provisioning and only restores %s explicitly', (role, skill) => {
    expect(hasBundledRoleDefaults(role, options()), role).toBe(true);
    restoreBundledRoleDefaults(role, options());
    const home = roleProfileHome(role, homeDir);
    // Profiles configured before the withdrawn v2 retry have only their
    // original markers. Startup must not treat that as permission to reset.
    for (const marker of ['.oxlyc-photography-on-demand-v2', '.oxlyc-dialogue-pause-v2']) fs.rmSync(path.join(home, marker), { force: true });
    const custom = `# Edited ${skill}\n\n## 最终时长与声音\n保留用户时长方案。\n\n## 交接资料与原文读取\n保留用户读取方案。\n\n## 布光参考（按需）\n保留用户布光方案。\n`;
    write(path.join(home, 'SOUL.md'), `# Edited ${role}\n`);
    write(path.join(home, 'skills', skill, 'SKILL.md'), custom);
    provisionFilmCrewProfiles({ homeDir, sourceDir: path.join(resourcesDir, 'film-crew-profiles-v2/profiles') });
    provisionStoryboardRole({ homeDir, sourceDir: path.join(resourcesDir, 'standalone-storyboard') });
    expect(fs.readFileSync(path.join(home, 'SOUL.md'), 'utf8')).toBe(`# Edited ${role}\n`);
    expect(fs.readFileSync(path.join(home, 'skills', skill, 'SKILL.md'), 'utf8')).toBe(custom);
    const result = restoreBundledRoleDefaults(role, options());
    expect(fs.readFileSync(path.join(result.backupPath, 'skills', skill, 'SKILL.md'), 'utf8')).toBe(custom);
    expect(fs.readFileSync(path.join(home, 'skills', skill, 'SKILL.md'), 'utf8')).not.toBe(custom);
  });

  it('rejects unknown roles and incomplete default assets before changing profile files', () => {
    expect(hasBundledRoleDefaults('user-role', options())).toBe(false);
    expect(() => restoreBundledRoleDefaults('../director', options())).toThrow('没有程序内置');
    const resources = path.join(root, 'incomplete');
    const defaults = path.join(resources, 'film-crew-profiles-v2/profiles/film-director');
    write(path.join(defaults, 'SOUL.md'), '# Default');
    fs.mkdirSync(path.join(defaults, 'skills'), { recursive: true });
    const home = roleProfileHome('director', homeDir);
    write(path.join(home, 'SOUL.md'), '# Keep');
    const before = tree(home);
    expect(() => restoreBundledRoleDefaults('director', { homeDir, resourcesDir: resources })).toThrow('不完整');
    expect(tree(home)).toEqual(before);
  });

  it('rejects malformed configuration without replacing the persona or skills', () => {
    const home = roleProfileHome('director', homeDir);
    write(path.join(home, 'SOUL.md'), '# Keep');
    write(path.join(home, 'config.yaml'), 'skills: [bad-shape]\n');
    const before = tree(home);
    expect(() => restoreBundledRoleDefaults('director', options())).toThrow('无法解析');
    expect(tree(home)).toEqual(before);
  });

  it('rolls back a late write failure and retains the original backup', () => {
    const home = roleProfileHome('director', homeDir);
    const configFile = path.join(home, 'config.yaml');
    write(path.join(home, 'SOUL.md'), '# Keep persona');
    write(configFile, 'model:\n  default: keep-model\n');
    write(path.join(home, 'skills/film-directing/SKILL.md'), '# Keep skill');
    const nativeWrite = fs.writeFileSync;
    let failOnce = true;
    vi.spyOn(fs, 'writeFileSync').mockImplementation((file, data, fileOptions) => {
      if (String(file) === configFile && failOnce) { failOnce = false; throw new Error('disk write failed'); }
      nativeWrite(file, data, fileOptions);
    });
    expect(() => restoreBundledRoleDefaults('director', options())).toThrow('原文件已还原');
    expect(fs.readFileSync(path.join(home, 'SOUL.md'), 'utf8')).toBe('# Keep persona');
    expect(fs.readFileSync(path.join(home, 'skills/film-directing/SKILL.md'), 'utf8')).toBe('# Keep skill');
    expect(fs.readFileSync(configFile, 'utf8')).toBe('model:\n  default: keep-model\n');
    const backups = fs.readdirSync(path.join(home, 'backups/role-defaults'));
    expect(backups).toHaveLength(1);
    expect(fs.readFileSync(path.join(home, 'backups/role-defaults', backups[0], 'skills/film-directing/SKILL.md'), 'utf8')).toBe('# Keep skill');
  });
});
