import fs from 'node:fs';
import path from 'node:path';
import { createHash } from 'node:crypto';
import { setImmediate as yieldToApp } from 'node:timers/promises';
import { parseDocument } from 'yaml';
import { writeJsonFileAtomic } from '../jsonFile';
import { projectWriterSessionFile } from '../ai/nativeCanvas/sessionStore';

/** No traversal through junctions/symlinks, even when the link points back inside. */
export function assertResetPath(root: string, target: string): void {
  const relative = path.relative(path.resolve(root), path.resolve(target));
  if (!relative || relative.startsWith('..') || path.isAbsolute(relative)) throw new Error('清理路径超出当前项目');
  let current = path.resolve(root);
  for (const part of relative.split(path.sep)) {
    current = path.join(current, part);
    try {
      if (fs.lstatSync(current).isSymbolicLink()) throw new Error('清理路径包含目录链接，未清空记录');
    } catch (error) { if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw error; }
  }
}

// Native histories only. Long-term role memories and knowledge are never task history.
const HISTORY = ['state.db', 'state.db-wal', 'state.db-shm', 'state.db-journal',
  'shared-state.db', 'shared-state.db-wal', 'shared-state.db-shm', 'shared-state.db-journal', 'spawn-ledger.json',
  'sessions', 'logs', 'runtime', 'cron', 'processes.json',
  'last_session', '.last_session', 'history', '.oxlyc-project-history-v1.json',
  'verification_evidence.db', 'verification_evidence.db-wal', 'verification_evidence.db-shm'];

async function digest(file: string): Promise<string> {
  const hash = createHash('sha256');
  for await (const chunk of fs.createReadStream(file)) hash.update(chunk);
  return hash.digest('hex');
}

function canvasReferences(payload: unknown, root: string): (file: string) => boolean {
  const strings: string[] = [];
  const visit = (value: unknown): void => {
    if (typeof value === 'string') { try { strings.push(decodeURIComponent(value).replaceAll('\\', '/').toLowerCase()); } catch { strings.push(value.toLowerCase()); } }
    else if (Array.isArray(value)) value.forEach(visit);
    else if (value && typeof value === 'object') Object.values(value).forEach(visit);
  };
  visit(payload);
  // Media URLs can include cache/download query parameters. Keep both forms so
  // literal filenames containing '?' or '#' remain protected as well.
  const references = strings.flatMap(value => [value, value.replace(/[?#].*$/, '')]);
  return file => {
    const absolute = file.replaceAll('\\', '/').toLowerCase();
    const relative = path.relative(root, file).replaceAll('\\', '/').toLowerCase();
    return references.some(value => value.includes(absolute) || value === relative || value.endsWith('/' + relative));
  };
}

export async function projectHistoryFiles(root: string, backup: string, projectId: string, payload: unknown, boardRoot?: string) {
  const native = path.join(root, '.oxlyc', 'hermes-bots-native');
  assertResetPath(root, backup);
  assertResetPath(root, native);
  const binding = path.join(native, 'oxlyc-project.json');
  if (fs.existsSync(binding)) {
    const value = JSON.parse(fs.readFileSync(binding, 'utf8'));
    if (value.projectId !== projectId || path.resolve(value.directory) !== path.resolve(root)) throw new Error('BOT 数据属于其他项目，未清空记录');
  }
  const homes = [native];
  const profiles = path.join(native, 'profiles');
  assertResetPath(root, profiles);
  if (fs.existsSync(profiles)) for (const name of fs.readdirSync(profiles)) {
    const home = path.join(profiles, name);
    assertResetPath(root, home);
    if (fs.statSync(home).isDirectory()) homes.push(home);
  }
  const files = new Set<string>();
  const ownerRoot = (file: string) => boardRoot && !path.relative(boardRoot, file).startsWith('..') && !path.isAbsolute(path.relative(boardRoot, file)) ? boardRoot : root;
  const collect = async (file: string): Promise<void> => {
    assertResetPath(ownerRoot(file), file);
    const stat = await fs.promises.stat(file).catch(error => { if (error.code === 'ENOENT') return null; throw error; });
    if (!stat) return;
    if (stat.isDirectory()) for (const name of await fs.promises.readdir(file)) await collect(path.join(file, name));
    else files.add(file);
  };
  for (const home of homes) for (const name of HISTORY) await collect(path.join(home, name));
  for (const name of ['hermes-bots.json', 'crew-deliveries', 'crew-inputs']) await collect(path.join(root, '.oxlyc', name));
  const writer = projectWriterSessionFile(root, projectId);
  if (writer) await collect(writer);
  if (boardRoot) await collect(path.join(boardRoot, 'logs'));

  // A canvas can reference even a text output inside a runtime/history folder.
  // Preserve that exact file; history databases are never accepted as canvas assets.
  const referenced = canvasReferences(payload, root);
  for (const file of files) {
    if (referenced(file)) {
      if (/\.(?:db|db-wal|db-shm)$/.test(file)) throw new Error('画布引用了会话数据库，请先将其另存为素材再清空');
      files.delete(file);
    }
  }
  const edits = new Map<string, string>();
  for (const home of homes) {
    const file = path.join(home, 'profile.yaml');
    assertResetPath(root, file);
    if (!fs.existsSync(file)) continue;
    const doc = parseDocument(fs.readFileSync(file, 'utf8'));
    if (doc.errors.length) throw new Error('BOT 配置无法解析，未清空记录');
    const meta = doc.toJSON()?.ui_meta;
    let changed = false;
    for (const key of Object.keys(meta || {})) if (key === 'hermes-bots-groups' || key.startsWith('oxlyc-bots-groups-')) {
      doc.deleteIn(['ui_meta', key]); changed = true;
    }
    if (changed) edits.set(file, doc.toString({ lineWidth: 0 }));
  }
  const marker = path.join(native, '.oxlyc-history-reset.json');
  edits.set(marker, JSON.stringify({ projectId, resetAt: Date.now() }));
  const saved = new Map<string, string | null>();
  for (const file of new Set([...files, ...edits.keys()])) {
    const owner = ownerRoot(file);
    assertResetPath(owner, file);
    const copy = path.join(backup, owner === root ? 'history' : 'board-history', path.relative(owner, file));
    assertResetPath(root, copy);
    if (fs.existsSync(file)) {
      await fs.promises.mkdir(path.dirname(copy), { recursive: true });
      await fs.promises.copyFile(file, copy);
      if (await digest(file) !== await digest(copy)) throw new Error('记录备份校验失败，未清空记录');
      saved.set(file, copy);
    } else saved.set(file, null);
  }
  writeJsonFileAtomic(path.join(backup, 'history-manifest.json'), [...saved.keys()].map(file => path.relative(root, file)));
  const changed: string[] = [];
  return {
    async apply(latestPayload: () => unknown) {
      for (const file of saved.keys()) {
        await yieldToApp();
        // Check after yielding. The final check/unlink is a single small main-loop
        // operation, so a newly saved canvas reference cannot slip between them.
        assertResetPath(ownerRoot(file), file);
        if (canvasReferences(latestPayload(), root)(file)) {
          if (/\.(?:db|db-wal|db-shm)$/.test(file) || edits.has(file)) throw new Error('画布引用了会话记录文件，请先将其另存为素材再清空');
          continue;
        }
        changed.push(file);
        const content = edits.get(file);
        if (content !== undefined) { fs.mkdirSync(path.dirname(file), { recursive: true }); fs.writeFileSync(file, content); }
        else fs.unlinkSync(file);
      }
    },
    async rollback() {
      for (const file of changed.reverse()) {
        await yieldToApp();
        assertResetPath(ownerRoot(file), file);
        const copy = saved.get(file);
        if (copy) {
          // Canvas edits made while clearing must not be replaced on failure.
          if (edits.has(file) || !fs.existsSync(file)) await fs.promises.copyFile(copy, file);
        }
        else if (fs.existsSync(file)) fs.unlinkSync(file);
      }
    },
  };
}
