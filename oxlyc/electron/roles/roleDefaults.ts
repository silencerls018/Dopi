import { app } from 'electron';
import fs from 'node:fs';
import { CREATIVE_WORKFLOW_MARKERS } from './creativeWorkflowMigration';
import { CREATIVE_ONLY_WORKFLOW_MARKER } from './creativeOnlyWorkflowMigration';
import path from 'node:path';
import { randomUUID } from 'node:crypto';
import { isMap, isSeq, parseDocument } from 'yaml';
import { profileNameForRole, roleProfileHome } from '../ai/hermes/roleProfileSync';
import { stripManagedCrewRules } from '../ai/hermes/aiCrewRules';
import { mirrorManagedSkillDirectories, readToolkitAlwaysLoad } from './filmCrewProvision';
import { STORYBOARD_ROLE_ID, STORYBOARD_SKILL_NAME } from './storyboardRole';

type Options = { resourcesDir?: string; homeDir?: string; profileHome?: string };
const CREW_PROFILES = new Set(['film-director', 'screenwriter', 'cinematographer', 'gaffer', 'production-designer']);

function defaultSource(roleId: string, options: Options): { profile: string; source: string; soulFile?: string; autoLoad?: string[]; preserve?: string[] } | null {
  // Validate the identifier before alias normalization can erase path separators.
  if (!/^[a-z0-9-]+$/i.test(roleId.trim())) return null;
  const profile = profileNameForRole(roleId);
  const root = options.resourcesDir ?? path.join(app.getAppPath(), 'resources');
  if (CREW_PROFILES.has(profile)) return { profile, source: path.join(root, 'film-crew-profiles-v2', 'profiles', profile) };
  if (profile === STORYBOARD_ROLE_ID) return { profile, source: path.join(root, 'standalone-storyboard') };
  if (profile === 'oxlyc') return { profile, source: path.join(root, 'bot-personas'), soulFile: 'oxlyc.md', autoLoad: [] };
  if (profile === 'blender-u5927-u5e08') return { profile, source: path.join(root, 'blender-bot') };
  if (profile === 'oxlyc-bot-jubao') return { profile, source: path.join(root, 'drama-bot'), autoLoad: ['short-drama'] };
  if (profile === 'oxlyc-bot-jingzai') return { profile, source: path.join(root, 'visual-director-bot'), autoLoad: ['ai-visual-director'], preserve: ['skills/ai-visual-director/state', 'skills/ai-visual-director/projects'] };
  return null;
}

export function hasBundledRoleDefaults(roleId: string, options: Options = {}): boolean {
  const defaults = defaultSource(roleId, options);
  return Boolean(defaults && fs.existsSync(path.join(defaults.source, defaults.soulFile ?? 'SOUL.md')) && (defaults.profile === 'oxlyc' || fs.existsSync(path.join(defaults.source, 'skills'))));
}

function assertLocal(target: string, root: string): void {
  const relative = path.relative(path.resolve(root), path.resolve(target));
  if (!relative || relative.startsWith(`..${path.sep}`) || relative === '..' || path.isAbsolute(relative)) throw new Error('恢复路径超出该岗位目录');
  for (let current = path.resolve(target); current !== path.resolve(root); current = path.dirname(current)) {
    if (fs.existsSync(current) && fs.lstatSync(current).isSymbolicLink()) throw new Error('岗位默认文件使用外链，请先将其改为本地文件再恢复');
  }
}

function assertSourceTree(root: string): void {
  for (const entry of fs.readdirSync(root, { withFileTypes: true })) {
    if (entry.isSymbolicLink()) throw new Error('岗位默认资源不允许外链');
    if (entry.isDirectory()) assertSourceTree(path.join(root, entry.name));
  }
}

/** Explicit user action only: restore bundled creative assets, preserving all other profile data. */
export function restoreBundledRoleDefaults(roleId: string, options: Options = {}): { profile: string; backupPath: string; restoredSkills: string[] } {
  const defaults = defaultSource(roleId, options);
  if (!defaults || !hasBundledRoleDefaults(roleId, options)) throw new Error('该角色没有程序内置的默认岗位包');
  const sourceSkills = path.join(defaults.source, 'skills');
  if (fs.existsSync(sourceSkills)) assertSourceTree(sourceSkills);
  const restoredSkills = (fs.existsSync(sourceSkills) ? fs.readdirSync(sourceSkills, { withFileTypes: true }) : [])
    .filter(entry => entry.isDirectory() && fs.existsSync(path.join(sourceSkills, entry.name, 'SKILL.md')))
    .map(entry => entry.name);
  const autoLoad = defaults.autoLoad ?? (defaults.profile === STORYBOARD_ROLE_ID ? [STORYBOARD_SKILL_NAME] : readToolkitAlwaysLoad(defaults.source));
  if ((defaults.profile !== 'oxlyc' && (!restoredSkills.length || !autoLoad.length)) || autoLoad.some(name => !restoredSkills.includes(name))) throw new Error('默认岗位技能或加载配置不完整');
  const soul = stripManagedCrewRules(fs.readFileSync(path.join(defaults.source, defaults.soulFile ?? 'SOUL.md'), 'utf8'));
  if (!soul.trim()) throw new Error('默认岗位人格为空');
  const home = options.profileHome ? path.resolve(options.profileHome) : roleProfileHome(defaults.profile, options.homeDir);
  if (fs.existsSync(home) && fs.lstatSync(home).isSymbolicLink()) throw new Error('岗位目录使用外链，请先改为本地目录再恢复');
  const configFile = path.join(home, 'config.yaml');
  const beforeConfig = fs.existsSync(configFile) ? fs.readFileSync(configFile, 'utf8') : '';
  const doc = parseDocument(beforeConfig);
  if (doc.errors.length || (doc.get('skills') !== undefined && !isMap(doc.get('skills')))) throw new Error('岗位配置无法解析，请先修正配置后恢复');
  const currentLoad = doc.getIn(['skills', 'auto_load']);
  if (currentLoad !== undefined && !isSeq(currentLoad)) throw new Error('岗位技能加载设置无法解析，请先修正配置后恢复');
  const currentNames = isSeq(currentLoad) ? currentLoad.toJSON() as unknown[] : [];
  if (restoredSkills.length) doc.setIn(['skills', 'auto_load'], [...currentNames.filter(name => typeof name !== 'string' || !restoredSkills.includes(name)), ...autoLoad]);
  const disabled = doc.getIn(['skills', 'disabled']);
  if (isSeq(disabled)) doc.setIn(['skills', 'disabled'], (disabled.toJSON() as unknown[]).filter(name => typeof name !== 'string' || !restoredSkills.includes(name)));
  const legacyLoad = doc.getIn(['skills', 'always_load']);
  if (isSeq(legacyLoad)) {
    const kept = (legacyLoad.toJSON() as unknown[]).filter(name => typeof name !== 'string' || !restoredSkills.includes(name));
    if (kept.length) doc.setIn(['skills', 'always_load'], kept);
    else doc.deleteIn(['skills', 'always_load']);
  }
  const afterConfig = restoredSkills.length ? doc.toString({ lineWidth: 0 }) : beforeConfig;
  const markers = CREW_PROFILES.has(defaults.profile) ? ['.oxlyc-native-crew-workflow-v1', '.oxlyc-native-skill-loading-v1', ...CREATIVE_WORKFLOW_MARKERS, CREATIVE_ONLY_WORKFLOW_MARKER] : [];
  const files = ['SOUL.md', 'config.yaml', ...restoredSkills.map(name => `skills/${name}`), ...markers];
  for (const file of files) assertLocal(path.join(home, file), home);
  for (const file of defaults.preserve ?? []) assertLocal(path.join(home, file), home);
  const backupPath = path.join(home, 'backups', 'role-defaults', randomUUID());
  assertLocal(backupPath, home);
  fs.mkdirSync(backupPath, { recursive: true });
  const existed = new Set<string>();
  for (const file of files) {
    const target = path.join(home, file);
    if (!fs.existsSync(target)) continue;
    existed.add(file);
    const backup = path.join(backupPath, file);
    fs.mkdirSync(path.dirname(backup), { recursive: true });
    fs.cpSync(target, backup, { recursive: true });
  }
  fs.writeFileSync(path.join(backupPath, 'manifest.json'), JSON.stringify({ profile: defaults.profile, restoredSkills, existed: [...existed], createdAt: new Date().toISOString() }, null, 2));
  try {
    if (restoredSkills.length) mirrorManagedSkillDirectories(sourceSkills, path.join(home, 'skills'));
    // These directories contain the user's committed work, not skill defaults.
    for (const relative of defaults.preserve ?? []) {
      const saved = path.join(backupPath, relative);
      if (fs.existsSync(saved)) fs.cpSync(saved, path.join(home, relative), { recursive: true });
    }
    fs.writeFileSync(path.join(home, 'SOUL.md'), soul, 'utf8');
    fs.writeFileSync(configFile, afterConfig, 'utf8');
    // Provisioning must also respect edits made after a manual restoration.
    for (const marker of markers) {
      const target = path.join(home, marker);
      if (!fs.existsSync(target)) fs.writeFileSync(target, 'User-controlled role defaults.\n');
    }
  } catch (error) {
    // All backups are retained, including when a late write fails.
    for (const file of files) {
      const target = path.join(home, file);
      assertLocal(target, home);
      if (file.startsWith('skills/')) fs.rmSync(target, { recursive: true, force: true });
      if (existed.has(file)) {
        fs.mkdirSync(path.dirname(target), { recursive: true });
        fs.cpSync(path.join(backupPath, file), target, { recursive: true });
      } else if (!file.startsWith('skills/')) fs.rmSync(target, { force: true });
    }
    throw new Error(`恢复未完成，原文件已还原；备份位于 ${backupPath}`, { cause: error });
  }
  return { profile: defaults.profile, backupPath, restoredSkills };
}
