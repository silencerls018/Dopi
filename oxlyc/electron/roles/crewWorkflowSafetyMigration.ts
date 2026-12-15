import fs from 'node:fs';
import path from 'node:path';
import { createHash, randomUUID } from 'node:crypto';
import { isMap, parseDocument } from 'yaml';

const SKILLS: Record<string, string> = {
  'film-director': 'film-directing', gaffer: 'acting-direction',
  cinematographer: 'cinematography', 'production-designer': 'production-design',
};
const LEGACY_MARKER = '.oxlyc-crew-workflow-safety-v3.json';
export const CREW_SAFETY_MARKER = '.oxlyc-crew-workflow-safety-v4.json';
type Row = { profile: string; path: string; action: 'replace' | 'retire'; previousSha256: string[] };
const hash = (value: string) => createHash('sha256').update(value.replace(/\r\n/g, '\n')).digest('hex');

function checked(root: string, relative: string): string {
  root = path.resolve(root);
  const file = path.resolve(root, relative), rel = path.relative(root, file);
  if (!rel || rel.startsWith('..') || path.isAbsolute(rel)) throw new Error('Crew repair path outside profile');
  for (let part = file; ; part = path.dirname(part)) {
    if (fs.existsSync(part) && fs.lstatSync(part).isSymbolicLink()) throw new Error('Crew repair cannot follow symbolic links');
    if (part === root) break;
  }
  return file;
}

/** A project may have moved. Resolve only a known backup ID inside this profile. */
function legacyConfig(home: string, marker: string): string | undefined {
  let receipt;
  try { receipt = JSON.parse(fs.readFileSync(marker, 'utf8')); }
  catch (error) { if (error instanceof SyntaxError) return; throw error; }
  if (!Array.isArray(receipt?.updated) || !receipt.updated.includes('config.yaml') || typeof receipt.backup !== 'string') return;
  const id = receipt.backup.match(/[\\/]backups[\\/]crew-workflow-safety[\\/]([a-f0-9]{8}-(?:[a-f0-9]{4}-){3}[a-f0-9]{12})$/i)?.[1];
  if (!id) return;
  const file = checked(home, `backups/crew-workflow-safety/${id}/config.yaml`);
  if (fs.existsSync(file)) return fs.readFileSync(file, 'utf8');
}

/** Reverse only the two unchanged feature restrictions written by v3. Hermes
 * owns approval and plugin settings, including existing explicit opt-ins. */
export function crewWorkflowSafetyConfig(text: string, original?: string): string {
  const doc = parseDocument(text);
  if (doc.errors.length || !isMap(doc.contents)) throw new Error('Invalid crew profile configuration');
  if (original === undefined) return text;
  const previous = parseDocument(original);
  if (previous.errors.length || !isMap(previous.contents)) return text;
  const old = previous.toJS(), current = doc.toJS();
  let changed = false;
  function restore(keys: string[], value: unknown) {
    changed = true;
    if (value !== undefined) { doc.setIn(keys, value); return; }
    doc.deleteIn(keys);
    // Do not leave empty sections created only by v3, or delete user fields.
    for (let n = keys.length - 1; n > 0; n--) {
      const parent = keys.slice(0, n), node = doc.getIn(parent, true);
      if (!isMap(node) || node.items.length || previous.hasIn(parent)) break;
      doc.deleteIn(parent);
    }
  }
  let disabled = old.agent?.disabled_toolsets ?? [];
  // Reconstruct v3's exact list, including its conversion of native scalar values.
  if (typeof disabled === 'string') {
    const parsed = disabled.trim().startsWith('[') ? parseDocument(disabled).toJS() : undefined;
    disabled = Array.isArray(parsed) ? parsed : [disabled];
  }
  if (Array.isArray(disabled) && disabled.every(value => typeof value === 'string') && !disabled.includes('code_execution')
      && JSON.stringify(current.agent?.disabled_toolsets) === JSON.stringify([...new Set([...disabled, 'code_execution'])])) {
    restore(['agent', 'disabled_toolsets'], old.agent?.disabled_toolsets);
  }
  const review = old.auxiliary?.background_review?.enabled;
  if ((review === undefined || review === true) && current.auxiliary?.background_review?.enabled === false) {
    restore(['auxiliary', 'background_review', 'enabled'], review);
  }
  return changed ? doc.toString({ lineWidth: 0 }) : text;
}

function atomicWrite(file: string, content: string): void {
  const temporary = `${file}.${randomUUID()}.tmp`;
  try { fs.writeFileSync(temporary, content, 'utf8'); fs.renameSync(temporary, file); }
  finally { fs.rmSync(temporary, { force: true }); }
}

/** One-time, hash-audited repair. Unknown edits are preserved and recorded, never reset. */
export function migrateCrewWorkflowSafety(sourceProfiles: string | undefined, profile: string, home: string): void {
  const skill = SKILLS[profile];
  if (!skill) return;
  const marker = checked(home, CREW_SAFETY_MARKER);
  if (fs.existsSync(marker)) return;
  const config = checked(home, 'config.yaml');
  if (!fs.existsSync(config)) return;
  const legacy = checked(home, LEGACY_MARKER);
  const upgraded = fs.existsSync(legacy);
  // The old receipt already covered the role files. Do not replay that migration.
  const manifest = !upgraded && sourceProfiles && path.join(sourceProfiles, '..', 'crew-workflow-safety-migration.json');
  const rows: Row[] = manifest && fs.existsSync(manifest) ? JSON.parse(fs.readFileSync(manifest, 'utf8')) : [];
  if (!Array.isArray(rows)) throw new Error('Invalid crew repair manifest');
  const changes: Array<{ relative: string; file: string; before: string; after?: string }> = [];
  const preserved: string[] = [];
  for (const row of rows.filter(row => row.profile === profile)) {
    if (!['replace', 'retire'].includes(row.action) || !Array.isArray(row.previousSha256)
      || row.previousSha256.some(value => !/^[a-f0-9]{64}$/.test(value))
      || !new RegExp(`^skills/${skill}/(?:SKILL\\.md|references/[a-z0-9-]+\\.md|scripts/[a-zA-Z0-9_.-]+)$`).test(row.path)) {
      throw new Error('Invalid crew repair entry');
    }
    const file = checked(home, row.path);
    if (!fs.existsSync(file)) continue; // Project profiles use external_dirs, not duplicate skills.
    const before = fs.readFileSync(file, 'utf8');
    const after = row.action === 'replace' ? fs.readFileSync(checked(path.join(sourceProfiles!, profile), row.path), 'utf8') : undefined;
    if (after !== undefined && hash(before) === hash(after)) continue;
    if (!row.previousSha256.includes(hash(before))) { preserved.push(row.path); continue; }
    changes.push({ relative: row.path, file, before, after });
  }
  const before = fs.readFileSync(config, 'utf8');
  const after = crewWorkflowSafetyConfig(before, upgraded ? legacyConfig(home, legacy) : undefined);
  if (after !== before) changes.push({ relative: 'config.yaml', file: config, before, after });
  const backup = checked(home, `backups/crew-workflow-safety/${randomUUID()}`);
  for (const change of changes) {
    const target = checked(backup, change.relative);
    fs.mkdirSync(path.dirname(target), { recursive: true });
    fs.writeFileSync(target, change.before, 'utf8');
  }
  const applied: typeof changes = [];
  try {
    for (const change of changes) {
      if (change.after === undefined) fs.unlinkSync(change.file);
      else atomicWrite(change.file, change.after);
      applied.push(change);
    }
    atomicWrite(marker, JSON.stringify({ updated: changes.map(row => row.relative), preserved, backup: changes.length ? backup : null }));
  } catch (error) {
    for (const change of applied.reverse()) atomicWrite(change.file, change.before);
    throw error;
  }
}
