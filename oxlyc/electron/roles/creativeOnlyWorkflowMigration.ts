import fs from 'node:fs';
import path from 'node:path';
import { createHash, randomUUID } from 'node:crypto';

export const CREATIVE_ONLY_WORKFLOW_MARKER = '.oxlyc-creative-only-workflow-v1';
const SKILLS: Record<string, string> = {
  'film-director': 'film-directing', gaffer: 'acting-direction',
  cinematographer: 'cinematography', 'production-designer': 'production-design',
};
const SECTIONS = ['原生协作与程序交付', '交接资料与原文读取'];
const hash = (text: string) => createHash('sha256').update(text.replace(/\r\n/g, '\n')).digest('hex');
type Row = { profile: string; path: string; previousSha256: string[] };

function section(text: string, heading: string): string | undefined {
  return text.match(new RegExp(`^## ${heading}\\n[\\s\\S]*?(?=^## |$(?![\\s\\S]))`, 'm'))?.[0];
}

/** Replace only app-owned transport sections in an otherwise user-edited skill. */
export function upgradeCreativeOnlySections(before: string, current: string): string | null {
  let result = before.replace(/\r\n/g, '\n');
  const source = current.replace(/\r\n/g, '\n');
  let changed = false;
  for (const heading of SECTIONS) {
    const previous = section(result, heading), replacement = section(source, heading);
    if (!previous || !replacement || previous === replacement) continue;
    result = result.replace(previous, replacement.trimEnd() + '\n\n');
    changed = true;
  }
  return changed ? result : null;
}

function checkedPath(root: string, relative: string): string;
function checkedPath(root: string, relative: string, preserveLinks: boolean): string | undefined;
function checkedPath(root: string, relative: string, preserveLinks = false): string | undefined {
  const resolvedRoot = path.resolve(root);
  const result = path.resolve(resolvedRoot, relative);
  const inside = path.relative(resolvedRoot, result);
  if (!inside || inside.startsWith('..') || path.isAbsolute(inside)) throw new Error('Creative-only migration path is outside its root');
  for (let current = result; ; current = path.dirname(current)) {
    if (fs.lstatSync(current, { throwIfNoEntry: false })?.isSymbolicLink()) {
      if (preserveLinks) return undefined;
      throw new Error('Creative-only migration cannot follow symbolic links');
    }
    if (current === resolvedRoot) break;
    if (path.dirname(current) === current) throw new Error('Creative-only migration path is outside its root');
  }
  return result;
}

/** Audited defaults update once; unrelated custom files and all project data stay user owned. */
export function migrateCreativeOnlyWorkflowDefaults(sourceProfiles: string, profile: string, home: string,
  stage: 'creative-only-workflow' | 'prompt-template-v2' | 'shot-continuity-v1' | 'shot-continuity-presentation-v2'
    | 'crew-compact-presentation-v4' | 'crew-concise-presentation-v5' | 'crew-shot-performance-v5' | 'crew-reaction-shots-v1' | 'crew-camera-batches-v1' = 'creative-only-workflow'): void {
  const skill = SKILLS[profile];
  if (!skill) return;
  sourceProfiles = path.resolve(sourceProfiles);
  home = path.resolve(home);
  const marker = checkedPath(home, stage === 'creative-only-workflow' ? CREATIVE_ONLY_WORKFLOW_MARKER : `.oxlyc-${stage}`);
  const manifest = path.join(sourceProfiles, '..', `${stage}-migration.json`);
  if (fs.existsSync(marker) || !fs.existsSync(manifest)) return;
  // Most project profiles load their skill from external_dirs. Never shadow it with a local copy.
  const localSkillOnly = stage !== 'creative-only-workflow' && stage !== 'prompt-template-v2';
  if (localSkillOnly) {
    const entry = checkedPath(home, `skills/${skill}/SKILL.md`, true);
    if (!entry || !fs.existsSync(entry)) return;
  }
  const rows = JSON.parse(fs.readFileSync(manifest, 'utf8')) as Row[];
  if (!Array.isArray(rows)) throw new Error('Invalid creative-only migration manifest');
  const changes: Array<{ relative: string; file: string; before?: string; after: string }> = [];
  const preserved: string[] = [], partial: string[] = [];
  const profileRows = rows.filter(item => item.profile === profile);
  if (!profileRows.length) return;
  for (const row of profileRows) {
    const prefix = `skills/${skill}/`;
    if (typeof row.path !== 'string' || !row.path.startsWith(prefix) ||
        (row.path !== `${prefix}SKILL.md` && !/^references\/[a-z0-9-]+\.md$/.test(row.path.slice(prefix.length))) ||
        !Array.isArray(row.previousSha256) || row.previousSha256.some(value => !/^[a-f0-9]{64}$/.test(value))) {
      throw new Error('Invalid creative-only migration path or hash');
    }
    const file = checkedPath(home, row.path, localSkillOnly);
    if (!file) { preserved.push(row.path); continue; }
    const source = checkedPath(path.join(sourceProfiles, profile), row.path);
    const before = fs.existsSync(file) ? fs.readFileSync(file, 'utf8') : undefined;
    if (localSkillOnly && before === undefined && row.previousSha256.length) {
      preserved.push(row.path);
      continue;
    }
    let after = fs.readFileSync(source, 'utf8');
    if (before !== undefined && hash(before) === hash(after)) continue;
    if (before !== undefined && !row.previousSha256.includes(hash(before))) {
      const upgraded = stage === 'creative-only-workflow' && row.path === `${prefix}SKILL.md` ? upgradeCreativeOnlySections(before, after) : null;
      if (upgraded === null) { preserved.push(row.path); continue; }
      after = upgraded;
      partial.push(row.path);
    }
    changes.push({ relative: row.path, file, before, after });
  }
  const backup = checkedPath(home, `backups/${stage}/${randomUUID()}`);
  for (const change of changes) {
    if (change.before === undefined) continue;
    const target = checkedPath(backup, change.relative);
    fs.mkdirSync(path.dirname(target), { recursive: true });
    fs.writeFileSync(target, change.before, 'utf8');
  }
  const applied: typeof changes = [];
  try {
    for (const change of changes) {
      fs.mkdirSync(path.dirname(change.file), { recursive: true });
      const temporary = `${change.file}.${randomUUID()}.tmp`;
      try { fs.writeFileSync(temporary, change.after, 'utf8'); fs.renameSync(temporary, change.file); }
      finally { fs.rmSync(temporary, { force: true }); }
      applied.push(change);
    }
    fs.mkdirSync(home, { recursive: true });
    fs.writeFileSync(marker, JSON.stringify({ updated: changes.map(change => change.relative), partial, preserved, backup: changes.length ? backup : null }), 'utf8');
  } catch (error) {
    for (const change of applied.reverse()) {
      if (change.before === undefined) fs.rmSync(change.file, { force: true });
      else fs.writeFileSync(change.file, change.before, 'utf8');
    }
    throw error;
  }
}

export function migrateShotContinuityDefaults(sourceProfiles: string, profile: string, home: string): void {
  migrateCreativeOnlyWorkflowDefaults(sourceProfiles, profile, home, 'shot-continuity-v1');
  migrateCreativeOnlyWorkflowDefaults(sourceProfiles, profile, home, 'shot-continuity-presentation-v2');
  migrateCreativeOnlyWorkflowDefaults(sourceProfiles, profile, home, 'crew-compact-presentation-v4');
  migrateCreativeOnlyWorkflowDefaults(sourceProfiles, profile, home, 'crew-concise-presentation-v5');
  if (profile === 'cinematographer') migrateCreativeOnlyWorkflowDefaults(sourceProfiles, profile, home, 'crew-shot-performance-v5');
  migrateCreativeOnlyWorkflowDefaults(sourceProfiles, profile, home, 'crew-reaction-shots-v1');
  if (profile === 'cinematographer' || profile === 'film-director') migrateCreativeOnlyWorkflowDefaults(sourceProfiles, profile, home, 'crew-camera-batches-v1');
}
