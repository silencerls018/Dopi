import fs from 'node:fs';
import path from 'node:path';
import { createHash, randomUUID } from 'node:crypto';

export const RETIRED_ART_REFERENCES = [
  'cinedance-location-map.md',
  'lira-art-01.md', 'lira-art-02.md', 'lira-art-03.md', 'lira-art-04.md', 'lira-art-05.md',
] as const;

const skillDir = 'skills/production-design';
const citationEdits = [
  {
    file: `${skillDir}/SKILL.md`,
    before: '不照抄 references/lira-art-*.md 里别的项目的模型路由。',
    after: '依据当前模型能力与本场需求选用，不套用其他项目的固定模型路由。',
  },
  {
    file: `${skillDir}/references/asset-prompt-conventions.md`,
    before: 'SKILL 同目录 `references/lira-art-*.md` 记录的是另一项目的模型路由（Soul / NBP / GPT Image 2 等），本机未必接入。**当作思路读，不当可用清单用**；本机没有的模型不要写进 modelKey。',
    after: '依据当前可用模型的真实能力与本场资产需求选择，不套用其他项目的固定模型路由；本机没有的模型不要写进 modelKey。',
  },
];

// Refuse linked paths: this retirement only owns literal files inside this profile.
function localPath(home: string, relative: string): string {
  let current = path.resolve(home);
  for (const part of ['', ...relative.split('/')]) {
    if (part) current = path.join(current, part);
    const stat = fs.lstatSync(current, { throwIfNoEntry: false });
    if (stat?.isSymbolicLink()) throw new Error(`Refusing linked art reference path: ${current}`);
  }
  return current;
}

/** Retire six named legacy references, even in profiles that skip default syncing.
 * Back up every affected file before changing any. No completion marker: a later
 * reintroduced copy is retired again, while repeat calls without changes do nothing.
 */
export function retireLegacyArtReferences(profile: string, profileHome: string): { removed: string[]; updated: string[]; backupPath?: string } {
  if (profile !== 'production-designer') return { removed: [], updated: [] };
  const changes: Array<{ relative: string; file: string; original: Buffer; replacement?: string }> = [];
  for (const name of RETIRED_ART_REFERENCES) {
    const relative = `${skillDir}/references/${name}`;
    const file = localPath(profileHome, relative);
    if (fs.existsSync(file)) changes.push({ relative, file, original: fs.readFileSync(file) });
  }
  for (const edit of citationEdits) {
    const file = localPath(profileHome, edit.file);
    if (!fs.existsSync(file)) continue;
    const original = fs.readFileSync(file);
    const text = original.toString('utf8');
    const replacement = text.replaceAll(edit.before, edit.after);
    if (replacement !== text) changes.push({ relative: edit.file, file, original, replacement });
  }
  if (!changes.length) return { removed: [], updated: [] };
  const backupPath = localPath(profileHome, `backups/retired-art-references-v1/${randomUUID()}`);
  fs.mkdirSync(backupPath, { recursive: true });
  for (const change of changes) {
    const backup = path.join(backupPath, change.relative);
    fs.mkdirSync(path.dirname(backup), { recursive: true });
    fs.writeFileSync(backup, change.original, { flag: 'wx' });
    if (!fs.readFileSync(backup).equals(change.original)) throw new Error(`Art reference backup verification failed: ${backup}`);
  }
  fs.writeFileSync(path.join(backupPath, 'manifest.json'), JSON.stringify(changes.map(change => ({
    path: change.relative,
    action: change.replacement === undefined ? 'remove' : 'update-citation',
    sha256: createHash('sha256').update(change.original).digest('hex'),
  })), null, 2) + '\n', { flag: 'wx' });
  // Abort if any file changed during backup, preserving newer edits for a retry.
  for (const change of changes) {
    if (!fs.readFileSync(localPath(profileHome, change.relative)).equals(change.original)) {
      throw new Error(`Art reference changed during backup: ${change.file}`);
    }
  }
  for (const change of changes) {
    if (change.replacement === undefined) fs.unlinkSync(change.file);
    else fs.writeFileSync(change.file, change.replacement);
  }
  return {
    removed: changes.filter(change => change.replacement === undefined).map(change => change.relative),
    updated: changes.filter(change => change.replacement !== undefined).map(change => change.relative),
    backupPath,
  };
}
