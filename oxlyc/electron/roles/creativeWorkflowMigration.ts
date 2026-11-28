import fs from 'node:fs';
import path from 'node:path';
import { createHash, randomUUID } from 'node:crypto';
import { upgradeProgramDeliverySections } from './programDeliverySectionUpgrade';
import { upgradeCrewHandoffSection, upgradeDialoguePauseSection } from './crewHandoffSectionUpgrade';

const MAIN_SKILLS: Record<string, string> = {
  'film-director': 'film-directing', gaffer: 'acting-direction',
  cinematographer: 'cinematography', 'production-designer': 'production-design',
};
const hash = (text: string) => createHash('sha256').update(text.replace(/\r\n/g, '\n')).digest('hex');
const MIGRATIONS = [
  ['creative-workflow-migration.json', '.oxlyc-creative-collaboration-v1'],
  ['bot-workflow-migration.json', '.oxlyc-native-bot-workflow-v2'],
  ['bot-reply-migration.json', '.oxlyc-native-bot-reply-v3'],
  ['program-delivery-migration.json', '.oxlyc-program-delivery-v1'],
  ['program-delivery-30s-migration.json', '.oxlyc-program-delivery-30s-v1'],
  ['crew-handoff-migration.json', '.oxlyc-crew-handoff-v1'],
  ['photography-on-demand-migration.json', '.oxlyc-photography-on-demand-v1'],
  ['dialogue-pause-migration.json', '.oxlyc-dialogue-pause-v1'],
] as const;
/** Restoring the current bundle also completes its migrations, protecting subsequent edits. */
export const CREATIVE_WORKFLOW_MARKERS = MIGRATIONS.map(([, marker]) => marker);

/** Upgrade known app defaults once. Edited skills stay user owned; reset remains explicit. */
export function migrateCreativeWorkflowDefaults(sourceProfiles: string, profile: string, home: string): void {
  for (const [manifest, marker] of MIGRATIONS) migrateDefaults(sourceProfiles, profile, home, manifest, marker);
}

function migrateDefaults(sourceProfiles: string, profile: string, home: string, filename: string, markerName: string): void {
  sourceProfiles = path.resolve(sourceProfiles);
  home = path.resolve(home);
  const skill = MAIN_SKILLS[profile];
  const marker = path.join(home, markerName);
  const manifest = path.join(sourceProfiles, '..', filename);
  if (!skill || fs.existsSync(marker) || !fs.existsSync(manifest)) return;
  const rows = JSON.parse(fs.readFileSync(manifest, 'utf8')) as Array<{ profile: string; path: string; previousSha256: string | null }>;
  const changes: Array<{ relative: string; file: string; before?: string; after: string }> = [];
  const preserved: string[] = [];
  for (const row of rows.filter(row => row.profile === profile)) {
    // Explicit app-owned paths only; never overwrite unrelated or user-edited skills.
    const references = ['prompt-template-body.md', 'prompt-template-responsibilities.md', 'prompt-template-decisions.md',
      ...(profile === 'cinematographer' ? ['handoff-contract.md', 'lighting-design.md'] : []),
      ...(profile === 'film-director' ? ['workflow-native.md', 'workflow-bot.md'] : [])];
    if (row.path !== `skills/${skill}/SKILL.md` && !references.some(name => row.path === `skills/${skill}/references/${name}`)) throw new Error('Invalid creative workflow migration path');
    const file = path.join(home, row.path);
    const source = path.join(sourceProfiles, profile, row.path);
    for (const [target, root] of [[file, home], [source, path.join(sourceProfiles, profile)]]) {
      for (let current = target; current !== root; current = path.dirname(current)) {
        if (path.dirname(current) === current) throw new Error('Creative workflow migration path is outside its root');
        if (fs.existsSync(current) && fs.lstatSync(current).isSymbolicLink()) throw new Error('Creative workflow migration cannot follow external links');
      }
    }
    const before = fs.existsSync(file) ? fs.readFileSync(file, 'utf8') : undefined;
    let after = fs.readFileSync(source, 'utf8');
    if (before === after) continue;
    if (before !== undefined && (row.previousSha256 === null || hash(before) !== row.previousSha256)) {
      const partial = filename === 'program-delivery-30s-migration.json' ? upgradeProgramDeliverySections(before, after)
        : filename === 'dialogue-pause-migration.json' ? upgradeDialoguePauseSection(before, after)
        : ['crew-handoff-migration.json', 'photography-on-demand-migration.json'].includes(filename) ? upgradeCrewHandoffSection(before, after) : null;
      if (partial === null) { preserved.push(row.path); continue; }
      after = partial;
    }
    if (before === undefined && row.previousSha256 !== null) continue;
    if (before === after) continue;
    changes.push({ relative: row.path, file, before, after });
  }
  const backup = path.join(home, 'backups', 'creative-collaboration', randomUUID());
  for (const change of changes) {
    if (change.before === undefined) continue;
    const target = path.join(backup, change.relative);
    fs.mkdirSync(path.dirname(target), { recursive: true });
    fs.writeFileSync(target, change.before, 'utf8');
  }
  const applied: typeof changes = [];
  try {
    for (const change of changes) {
      const temp = `${change.file}.${randomUUID()}.tmp`;
      fs.mkdirSync(path.dirname(change.file), { recursive: true });
      try { fs.writeFileSync(temp, change.after, 'utf8'); fs.renameSync(temp, change.file); }
      finally { fs.rmSync(temp, { force: true }); }
      applied.push(change);
    }
    fs.writeFileSync(marker, JSON.stringify({ updated: changes.map(change => change.relative), preserved, backup: changes.length ? backup : null }), 'utf8');
  } catch (error) {
    for (const change of applied.reverse()) {
      if (change.before === undefined) fs.rmSync(change.file, { force: true });
      else fs.writeFileSync(change.file, change.before, 'utf8');
    }
    throw error;
  }
}
