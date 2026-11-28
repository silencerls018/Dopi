import { app } from 'electron';
import fs from 'node:fs';
import path from 'node:path';
import { hermesProfileHome, hermesRoot } from '../ai/hermes/hermesHome';
import { ensureRoleProfileApiKey, syncApiRuntimeToProfile } from '../ai/hermes/roleProfileSync';
import { resolveGeneralApiRuntime, type RoleApiRuntime } from '../roles/roleProfileStore';
import { verifiedBundledSkillData } from './bundledSkillIntegrity';

export const BLENDER_BOT_PROFILE = 'blender-u5927-u5e08';
export const BLENDER_BOT_SKILLS = ['blender-core', 'blender-ops', 'blender-scene-assets', 'blender-setup', 'blender-workflow', 'deepwhite-blender-previs', 'interior-modeling-render'] as const;
const SEED_MARKER = '.oxlyc-blender-bot-v1.json';
const PROFILE_FILES = new Set(['SOUL.md', 'profile.yaml', 'config.yaml', 'assets/avatar.png']);

type BundleManifest = { version: number; profile: string; skills: string[]; files: { path: string; sha256: string }[] };

/** Seed the same native Hermes identity, with no export of its runtime data.
 * Existing files belong to the user; only absent files are installed. */
export function provisionBlenderBot(options: {
  sourceDir?: string;
  homeDir?: string;
  initialRuntime?: RoleApiRuntime | null;
} = {}): { home: string; written: number; skipped: boolean } {
  const home = hermesProfileHome(BLENDER_BOT_PROFILE, options.homeDir);
  const marker = path.join(hermesRoot(options.homeDir), SEED_MARKER);
  // A native profile deletion must remain effective across application restarts.
  if (!fs.existsSync(home) && fs.existsSync(marker)) return { home, written: 0, skipped: true };
  const source = options.sourceDir ?? path.join(app.getAppPath(), 'resources', 'blender-bot');
  const manifestBytes = fs.readFileSync(path.join(source, 'SOURCE.json'));
  const manifest = JSON.parse(manifestBytes.toString('utf8')) as BundleManifest;
  if (manifest.version !== 1 || manifest.profile !== BLENDER_BOT_PROFILE
    || JSON.stringify(manifest.skills) !== JSON.stringify(BLENDER_BOT_SKILLS) || !Array.isArray(manifest.files)) {
    throw new Error('Blender 大师资源清单无效');
  }
  const paths = new Set<string>();
  // Validate every source file before creating or repairing anything in Hermes.
  const payload = manifest.files.map(entry => {
    const parts = entry.path.split('/');
    const skillFile = parts[0] === 'skills' && BLENDER_BOT_SKILLS.some(name => name === parts[1])
      && parts.length >= 3 && /\.(md|yaml|py|mjs)$/.test(entry.path);
    if ((!PROFILE_FILES.has(entry.path) && !skillFile) || paths.has(entry.path)
      || parts.some(part => !part || part === '.' || part === '..' || part.includes('\\') || part.includes(':'))) {
      throw new Error(`Blender 大师资源路径无效：${entry.path}`);
    }
    paths.add(entry.path);
    let input = source;
    for (const part of parts) {
      input = path.join(input, part);
      if (fs.lstatSync(input).isSymbolicLink()) throw new Error('Blender 大师资源不允许符号链接');
    }
    const data = verifiedBundledSkillData(fs.readFileSync(input), entry.sha256);
    if (!data) throw new Error(`Blender 大师资源校验失败：${entry.path}`);
    return { relative: entry.path, data };
  });
  for (const required of [...PROFILE_FILES, ...BLENDER_BOT_SKILLS.map(name => `skills/${name}/SKILL.md`)]) {
    if (!paths.has(required)) throw new Error(`Blender 大师资源不完整：${required}`);
  }
  payload.push({ relative: 'blender-skills-source.json', data: manifestBytes });
  fs.mkdirSync(home, { recursive: true });
  if (fs.lstatSync(home).isSymbolicLink()) throw new Error('Blender 大师安装目录不允许符号链接');
  let written = 0;
  let createdConfig = false;
  for (const entry of payload) {
    let directory = home;
    for (const part of entry.relative.split('/').slice(0, -1)) {
      directory = path.join(directory, part);
      if (!fs.existsSync(directory)) fs.mkdirSync(directory);
      const stat = fs.lstatSync(directory);
      if (!stat.isDirectory() || stat.isSymbolicLink()) throw new Error('Blender 大师安装子目录无效');
    }
    try {
      fs.writeFileSync(path.join(home, entry.relative), entry.data, { flag: 'wx' });
      written += 1;
      if (entry.relative === 'config.yaml') createdConfig = true;
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== 'EEXIST') throw error;
    }
  }
  if (createdConfig) {
    // Resolve credentials locally on first installation; never ship them or
    // replace an existing BOT's explicit model/provider/approval preferences.
    syncApiRuntimeToProfile(options.initialRuntime === undefined ? resolveGeneralApiRuntime() : options.initialRuntime, home);
    ensureRoleProfileApiKey(BLENDER_BOT_PROFILE, options.homeDir);
  }
  if (!fs.existsSync(marker)) fs.writeFileSync(marker, JSON.stringify({ version: 1, profile: BLENDER_BOT_PROFILE }) + '\n', { flag: 'wx' });
  return { home, written, skipped: false };
}
