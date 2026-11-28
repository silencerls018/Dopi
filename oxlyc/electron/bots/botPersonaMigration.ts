import { app } from 'electron';
import fs from 'node:fs';
import path from 'node:path';
import { createHash, randomUUID } from 'node:crypto';
import { migrateLegacySkillAutoLoad } from '../ai/hermes/roleProfileConfig';
import { parse } from 'yaml';

type Row = { profile: string; target: string; source: string; previousSha256: string | string[] | null };
const digest = (text: string) => createHash('sha256').update(text.replace(/\r\n/g, '\n').trimEnd()).digest('hex');

/** Upgrade only known defaults. Customized files, disabled skills, models,
 * histories and memories remain user-owned. Each changed file is backed up. */
export function migrateBotPersona(profile: string, home: string, resources = path.join(app.getAppPath(), 'resources')): string[] {
  if (!fs.existsSync(path.join(home, 'config.yaml'))) return [];
  const manifest: Row[] = JSON.parse(fs.readFileSync(path.join(resources, 'bot-persona-migration.json'), 'utf8'));
  const changes: { relative: string; before: string | null; after: string }[] = [];
  const safePath = (root: string, relative: string): string => {
    const parts = relative.split('/');
    if (parts.some(part => !part || part === '.' || part === '..' || /[\\:]/.test(part))) throw new Error('Invalid persona migration path');
    let file = root;
    for (const part of ['', ...parts]) {
      file = path.join(file, part);
      if (fs.existsSync(file) && fs.lstatSync(file).isSymbolicLink()) throw new Error('Persona migration cannot follow links');
    }
    return file;
  };
  for (const row of manifest.filter(item => item.profile === profile)) {
    if (row.target !== 'SOUL.md' && !/^skills\/[a-z0-9-]+\/(?:SKILL\.md|references\/[a-z0-9-]+\.md|scripts\/[a-z0-9_]+\.py)$/.test(row.target)) throw new Error('Invalid persona migration target');
    const target = safePath(home, row.target);
    // Project profiles normally use external_dirs; do not duplicate their skills.
    if (row.target.startsWith('skills/') && !fs.existsSync(path.join(home, 'skills', row.target.split('/')[1], 'SKILL.md'))) continue;
    const before = fs.existsSync(target) ? fs.readFileSync(target, 'utf8') : null;
    const after = fs.readFileSync(safePath(resources, row.source), 'utf8');
    if (before !== null && digest(before) === digest(after)) continue;
    if (before === null ? row.previousSha256 !== null : ![row.previousSha256].flat().includes(digest(before))) continue;
    changes.push({ relative: row.target, before, after });
  }
  const config = fs.readFileSync(safePath(home, 'config.yaml'), 'utf8');
  // A customized entry must not lose its only routing instructions when SOUL
  // is trimmed. Resolve skills in native order, including project external_dirs.
  const entry = ({ 'blender-u5927-u5e08': 'blender-core', 'oxlyc-bot-jubao': 'short-drama', 'oxlyc-bot-jingzai': 'ai-visual-director' } as Record<string,string>)[profile];
  if (entry) {
    const external = parse(config)?.skills?.external_dirs;
    const roots = [path.join(home, 'skills'), ...(Array.isArray(external) ? external : [])].filter(value => typeof value === 'string');
    const root = roots.find(value => fs.existsSync(path.join(value, entry, 'SKILL.md')));
    const effective = (relative: string): string => {
      const file = root ? path.join(root, entry, relative) : '';
      return changes.find(change => path.join(home, change.relative) === file)?.after
        ?? (file && fs.existsSync(file) ? fs.readFileSync(file, 'utf8') : '');
    };
    if (!effective('SKILL.md').includes('references/oxlyc-host.md') || !effective('references/oxlyc-host.md').includes('oxlyc-persona-workflow-v1')) {
      const soul = changes.findIndex(change => change.relative === 'SOUL.md');
      if (soul >= 0) changes.splice(soul, 1);
    }
  }
  const upgraded = migrateLegacySkillAutoLoad(config);
  if (upgraded !== config) changes.push({ relative: 'config.yaml', before: config, after: upgraded });
  // Install the replacement instructions before removing them from identity.
  changes.sort((a, b) => Number(a.relative === 'SOUL.md') - Number(b.relative === 'SOUL.md'));
  for (const change of changes) {
    const target = safePath(home, change.relative);
    if ((fs.existsSync(target) ? fs.readFileSync(target, 'utf8') : null) !== change.before) throw new Error('Profile changed during persona migration; retry required');
    const backup = safePath(home, `backups/persona-skills-v1/${change.relative}`);
    if (change.before !== null && !fs.existsSync(backup)) {
      fs.mkdirSync(path.dirname(backup), { recursive: true }); fs.writeFileSync(backup, change.before, { flag: 'wx' });
    }
    fs.mkdirSync(path.dirname(target), { recursive: true });
    const temporary = `${target}.${randomUUID()}.tmp`;
    try { fs.writeFileSync(temporary, change.after); fs.renameSync(temporary, target); }
    finally { fs.rmSync(temporary, { force: true }); }
  }
  return changes.map(change => change.relative);
}
