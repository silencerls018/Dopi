import fs from 'node:fs';
import path from 'node:path';
import { randomUUID } from 'node:crypto';
import { isSeq, parseDocument } from 'yaml';

const MANAGED_OPT_OUT = 'Bundled skills are referenced via skills.external_dirs (oxlyc).';

/** Remove only Oxlyc's former native-skill overrides. Never copy, prune or edit Hermes skills. */
export function releaseNativeSkillOwnership(home: string, hermesSourceDir = process.env.OXLYC_HERMES_SOURCE_DIR || ''): void {
  const marker = path.join(home, '.no-bundled-skills');
  if (!fs.existsSync(marker) || fs.lstatSync(marker).isSymbolicLink()) return;
  const markerText = fs.readFileSync(marker, 'utf8');
  if (markerText.trim() !== MANAGED_OPT_OUT || !hermesSourceDir.trim()) return;
  const config = path.join(home, 'config.yaml');
  if (fs.existsSync(config) && fs.lstatSync(config).isSymbolicLink()) return;
  const before = fs.existsSync(config) ? fs.readFileSync(config, 'utf8') : '';
  const doc = parseDocument(before);
  if (doc.errors.length) throw new Error('旧技能适配设置无法解析，保留原文件');
  const sourceRoot = path.resolve(hermesSourceDir);
  const normalized = (value: string): string => path.resolve(value).replace(/\\/g, '/').toLowerCase();
  const currentBundled = normalized(path.join(sourceRoot, 'skills'));
  const cacheRoot = normalized(path.dirname(sourceRoot));
  const ownedPath = (value: unknown): boolean => {
    if (typeof value !== 'string') return false;
    const target = normalized(value);
    if (target === currentBundled) return true;
    const relative = target.startsWith(`${cacheRoot}/`) ? target.slice(cacheRoot.length + 1) : '';
    return path.basename(path.dirname(sourceRoot)) === 'hermes-agent-sources' && /^[a-f0-9]{40}\/skills$/.test(relative);
  };
  const externalNode = doc.getIn(['skills', 'external_dirs']);
  const external = isSeq(externalNode) ? externalNode.toJSON() as unknown[] : undefined;
  let after = before;
  if (Array.isArray(external) && external.some(ownedPath)) {
    const kept = external.filter(value => !ownedPath(value));
    if (kept.length) doc.setIn(['skills', 'external_dirs'], kept);
    else doc.deleteIn(['skills', 'external_dirs']);
    after = doc.toString({ lineWidth: 0 });
  }
  // The retired local-only BOT block also forced discovery off.
  if (Array.isArray(external) && external.length === 0 && doc.getIn(['skills', 'project_discovery']) === false) {
    doc.deleteIn(['skills', 'project_discovery']);
    doc.deleteIn(['skills', 'external_dirs']);
    after = doc.toString({ lineWidth: 0 });
  }
  const backup = path.join(home, 'backups', 'native-skill-adapter-retirement', randomUUID());
  fs.mkdirSync(backup, { recursive: true });
  fs.writeFileSync(path.join(backup, '.no-bundled-skills'), markerText);
  if (fs.existsSync(config)) fs.writeFileSync(path.join(backup, 'config.yaml'), before);
  try {
    if (after !== before) fs.writeFileSync(config, after);
    fs.rmSync(marker);
  } catch (error) {
    if (after !== before) fs.writeFileSync(config, before);
    if (!fs.existsSync(marker)) fs.writeFileSync(marker, markerText);
    throw new Error(`旧技能适配设置撤除失败；备份位于 ${backup}`, { cause: error });
  }
}
