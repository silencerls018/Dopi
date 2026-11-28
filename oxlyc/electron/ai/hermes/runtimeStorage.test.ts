import { afterEach, describe, expect, it, vi } from 'vitest';
import { promises as fs } from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import { createHash, generateKeyPairSync, randomUUID, sign } from 'node:crypto';
import { acknowledgeLegacyOfficialSelection, prepareHermesRuntimeStorage, resolveHermesRuntimeStorage } from './runtimeStorage';
import { verifyReleaseEnvelope, type ReleaseData, type ReleasePolicy } from './portable/manifest';
import { verifyRuntimeInventory } from './portable/archive';

const roots: string[] = [], pair = generateKeyPairSync('ed25519');
const digest = (bytes: Buffer | string) => createHash('sha256').update(bytes).digest('hex');
const publicKeyPem = pair.publicKey.export({ format: 'pem', type: 'spki' }).toString();
const keyId = digest(pair.publicKey.export({ format: 'der', type: 'spki' })).slice(0, 16);
const policy: ReleasePolicy = { publicKeyPem, appVersion: '0.19.15', platform: 'win32', arch: 'x64', minimumSequence: 4,
  allowedOrigins: new Set(['https://runtime.example']) };
const files: Record<string, Buffer> = {
  'manifest.json': Buffer.from('{}'), 'tools/python/python.exe': Buffer.from('MZpython'), 'bin/hermes.exe': Buffer.from('MZhermes'),
  'runtime/python.py': Buffer.from('print("bootstrap")'), 'repo/hermes_cli/main.py': Buffer.from('pass'),
  'venv/Lib/site-packages/fixture.py': Buffer.from('pass'), 'desktop/index.html': Buffer.from('<html>fixture</html>'),
  'desktop/oxlyc-build.json': Buffer.from(JSON.stringify({ version: '0.23.1', sha: 'a'.repeat(40) })),
};
const data: ReleaseData = { schema: 'dopi-hermes-release/v1', releaseId: 'hermes-0.23.1-dopi.1-win-x64', sequence: 4,
  hermes: { version: '0.23.1', sha: 'a'.repeat(40) }, platform: 'win32', arch: 'x64', minimumAppVersion: '0.19.14', createdAt: '2026-11-10T00:00:00.000Z',
  archive: { url: 'https://runtime.example/archive', format: 'tar.gz', size: 100, sha256: 'b'.repeat(64), unpackedSize: Object.values(files).reduce((n, b) => n + b.length, 0) },
  runtime: { python: 'tools/python/python.exe', bootstrap: 'runtime/python.py', worker: 'bin/hermes.exe', repo: 'repo', sitePackages: 'venv/Lib/site-packages', desktop: 'desktop' },
  files: Object.fromEntries(Object.entries(files).map(([name, bytes]) => [name, { size: bytes.length, sha256: digest(bytes) }])) };
const payload = Buffer.from(JSON.stringify(data));
const envelope = JSON.stringify({ keyId, payload: payload.toString('base64'), signature: sign(null, payload, pair.privateKey).toString('base64') });
const release = verifyReleaseEnvelope(envelope, policy);
async function fixture(legacy = true) {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), 'hermes-storage-test-')); roots.push(root);
  const exe = path.join(root, 'D盘 模拟安装', 'DOPI.exe'), userData = path.join(root, 'legacy-user-data');
  await fs.mkdir(path.dirname(exe), { recursive: true }); await fs.mkdir(userData);
  const paths = resolveHermesRuntimeStorage(exe, userData), slot = randomUUID();
  const source = path.join(paths.legacyStable, 'versions', slot, 'payload');
  if (legacy) {
    for (const [relative, bytes] of Object.entries(files)) { const file = path.join(source, relative); await fs.mkdir(path.dirname(file), { recursive: true }); await fs.writeFile(file, bytes); }
    await fs.writeFile(path.join(path.dirname(source), 'release.json'), envelope);
    await fs.writeFile(path.join(paths.legacyStable, 'active.json'), JSON.stringify({ schema: 1, slot, releaseId: data.releaseId }));
  }
  const privateFile = path.join(userData, 'roles-and-chat-sentinel.json');
  await fs.writeFile(privateFile, 'must remain exact');
  return { root, exe, paths, slot, source, privateFile };
}
const preflight = async (runtime: { root: string }) => { await verifyRuntimeInventory(runtime.root, release); };
afterEach(async () => { vi.restoreAllMocks(); for (const root of roots.splice(0)) await fs.rm(root, { recursive: true, force: true }); });

describe('Hermes storage follows each edition installation', () => {
  it('keeps the V8 installation owner separate while using the same companion layout', async () => {
    const f = await fixture(false);
    const paths = resolveHermesRuntimeStorage(f.exe, path.dirname(f.paths.legacyStable), 'com.oxlyc.v8');
    await prepareHermesRuntimeStorage(paths, policy);
    const marker = await fs.readFile(path.join(paths.root, '.dopi-hermes-runtime-owner.ini'), 'utf16le');
    expect(marker).toContain('appId=com.oxlyc.v8');
    await expect(prepareHermesRuntimeStorage(f.paths, policy)).rejects.toThrow('HERMES_RUNTIME_STORAGE_UNOWNED');
    expect(await fs.readFile(f.privateFile, 'utf8')).toBe('must remain exact');
  });
  it('preserves a signed old authorized release without executing it or blocking the new download', async () => {
    const f = await fixture(), check = vi.fn();
    const oldPointer = await fs.readFile(path.join(f.paths.legacyStable, 'active.json'));
    const result = await prepareHermesRuntimeStorage(f.paths,
      { ...policy, fixedReleaseId: 'dopi-controlled-new', minimumSequence: release.sequence + 1 }, { preflight: check });
    expect(result).toMatchObject({ migratedStable: false, legacyStableUpgradeRequired: true });
    expect(check).not.toHaveBeenCalled();
    expect(await fs.readFile(path.join(f.paths.legacyStable, 'active.json'))).toEqual(oldPointer);
    await expect(fs.stat(path.join(f.paths.stable, 'active.json'))).rejects.toThrow();
    await verifyRuntimeInventory(f.source, release);
    expect(await fs.readFile(f.privateFile, 'utf8')).toBe('must remain exact');
  });
  it('creates only the owned companion store, with the exact NSIS UTF-16 marker and no user-data relocation', async () => {
    const f = await fixture(false), result = await prepareHermesRuntimeStorage(f.paths, policy);
    expect(result.migratedStable).toBe(false); expect(result.legacyOfficialSelected).toBe(false);
    expect(f.paths.root).toBe(path.dirname(f.exe) + '.hermes-runtime');
    const marker = await fs.readFile(path.join(f.paths.root, '.dopi-hermes-runtime-owner.ini'));
    expect(marker.subarray(0, 2)).toEqual(Buffer.from([0xff, 0xfe]));
    expect(marker.subarray(2).toString('utf16le')).toContain(`installDir=${path.dirname(f.exe)}\r\n`);
    expect((await fs.readdir(f.paths.root)).sort()).toEqual(['.dopi-hermes-runtime-owner.ini', 'build', 'official', 'stable']);
    expect(await fs.readFile(f.privateFile, 'utf8')).toBe('must remain exact');
  });
  it('migrates a signed runtime with both inventories and preflight, retaining release sequence and separate user data', async () => {
    const f = await fixture(); let checked = 0;
    const result = await prepareHermesRuntimeStorage(f.paths, policy, { preflight: async runtime => {
      expect(runtime.root.startsWith(f.paths.stable + path.sep)).toBe(true);
      expect(await fs.readFile(path.join(f.source, 'runtime/python.py'))).toEqual(files['runtime/python.py']);
      await preflight(runtime); checked++;
    } });
    expect(checked).toBe(1); expect(result).toMatchObject({ migratedStable: true, migratedSequence: 4, legacyCleanupPending: false });
    const selected = JSON.parse(await fs.readFile(path.join(f.paths.stable, 'active.json'), 'utf8'));
    expect(selected.releaseId).toBe(data.releaseId);
    expect(await fs.readFile(path.join(f.paths.stable, 'versions', selected.slot, 'release.json'), 'utf8')).toBe(envelope);
    await expect(fs.stat(f.paths.legacyStable)).rejects.toMatchObject({ code: 'ENOENT' });
    expect(await fs.readFile(f.privateFile, 'utf8')).toBe('must remain exact');
  });
  it('retains unknown files in the legacy store while reclaiming only the verified active program files', async () => {
    const f = await fixture(), note = path.join(f.paths.legacyStable, 'my-note.txt'); await fs.writeFile(note, 'personal');
    const result = await prepareHermesRuntimeStorage(f.paths, policy, { preflight });
    expect(result.migratedStable).toBe(true); expect(result.legacyCleanupPending).toBe(false);
    expect(await fs.readFile(note, 'utf8')).toBe('personal');
    await expect(fs.stat(f.source)).rejects.toMatchObject({ code: 'ENOENT' });
    const journal = JSON.parse(await fs.readFile(path.join(f.paths.build, 'storage-migration.json'), 'utf8'));
    expect(journal.phase).toBe('complete');
    const enumeration = vi.spyOn(fs, 'readdir');
    expect((await prepareHermesRuntimeStorage(f.paths, policy)).legacyCleanupPending).toBe(false);
    expect(enumeration.mock.calls.some(([folder]) => String(folder).startsWith(path.join(f.paths.stable, 'versions')))).toBe(false);
    expect(await fs.readFile(note, 'utf8')).toBe('personal');
  });
  it('resumes a committed cleanup after a locked file and removes only empty known store containers', async () => {
    const f = await fixture(), unlink = fs.unlink.bind(fs); let removed = 0;
    await fs.mkdir(path.join(f.paths.legacyStable, 'downloads')); await fs.mkdir(path.join(f.paths.legacyStable, 'transactions'));
    vi.spyOn(fs, 'unlink').mockImplementation(async file => {
      if (String(file).startsWith(f.source + path.sep) && ++removed === 3) throw Object.assign(Error('locked'), { code: 'EPERM' });
      return unlink(file);
    });
    const probe = vi.fn(preflight), first = await prepareHermesRuntimeStorage(f.paths, policy, { preflight: probe });
    expect(first).toMatchObject({ migratedStable: true, legacyCleanupPending: true });
    const active = await fs.readFile(path.join(f.paths.stable, 'active.json'), 'utf8');
    expect(removed).toBe(3); vi.restoreAllMocks();
    const second = await prepareHermesRuntimeStorage(f.paths, policy);
    expect(second).toMatchObject({ migratedStable: false, legacyCleanupPending: false });
    expect(await fs.readFile(path.join(f.paths.stable, 'active.json'), 'utf8')).toBe(active);
    expect(probe).toHaveBeenCalledTimes(1);
    await expect(fs.stat(f.paths.legacyStable)).rejects.toMatchObject({ code: 'ENOENT' });
  });
  it('never resumes cleanup when either the committed destination or remaining source file changes', async () => {
    for (const changed of ['destination', 'source']) {
      const f = await fixture(), unlink = fs.unlink.bind(fs); let blocked = false;
      vi.spyOn(fs, 'unlink').mockImplementation(async file => {
        if (!blocked && String(file).startsWith(f.source + path.sep)) { blocked = true; throw Object.assign(Error('locked'), { code: 'EPERM' }); }
        return unlink(file);
      });
      expect((await prepareHermesRuntimeStorage(f.paths, policy, { preflight })).legacyCleanupPending).toBe(true);
      vi.restoreAllMocks();
      const pointer = JSON.parse(await fs.readFile(path.join(f.paths.stable, 'active.json'), 'utf8'));
      const target = changed === 'source' ? f.source : path.join(f.paths.stable, 'versions', pointer.slot, 'payload');
      await fs.writeFile(path.join(target, 'runtime/python.py'), 'private edit must survive');
      expect((await prepareHermesRuntimeStorage(f.paths, policy)).legacyCleanupPending).toBe(true);
      expect(await fs.readFile(path.join(target, 'runtime/python.py'), 'utf8')).toBe('private edit must survive');
      expect(await fs.stat(path.join(f.source, 'tools/python/python.exe'))).toBeTruthy();
    }
  });
  it('checks destination free space before copying a payload or deleting the legacy runtime', async () => {
    const f = await fixture(), volume = await fs.statfs(f.root), copied = vi.spyOn(fs, 'copyFile');
    vi.spyOn(fs, 'statfs').mockResolvedValue({ ...volume, bavail: 0 });
    await expect(prepareHermesRuntimeStorage(f.paths, policy, { preflight })).rejects.toThrow('INSUFFICIENT_RUNTIME_DISK_SPACE');
    expect(copied).not.toHaveBeenCalled(); await verifyRuntimeInventory(f.source, release);
    await expect(fs.stat(path.join(f.paths.stable, 'active.json'))).rejects.toMatchObject({ code: 'ENOENT' });
  });
  it.each(['signature', 'payload'])('rejects a damaged legacy %s without publishing a selection or deleting its source', async kind => {
    const f = await fixture(), probe = vi.fn(preflight);
    if (kind === 'signature') await fs.writeFile(path.join(path.dirname(f.source), 'release.json'), envelope.replace('"signature":"', '"signature":"AAAA'));
    else await fs.writeFile(path.join(f.source, 'runtime/python.py'), 'corrupt');
    await expect(prepareHermesRuntimeStorage(f.paths, policy, { preflight: probe })).rejects.toThrow();
    expect(probe).not.toHaveBeenCalled(); expect(await fs.stat(f.source)).toBeTruthy();
    await expect(fs.stat(path.join(f.paths.stable, 'active.json'))).rejects.toMatchObject({ code: 'ENOENT' });
  });
  it('requires a successful real preflight and resumes its journal after a failed preflight', async () => {
    const f = await fixture();
    await expect(prepareHermesRuntimeStorage(f.paths, policy, { preflight: async () => { throw Error('actual startup failed'); } })).rejects.toThrow('actual startup failed');
    const journal = JSON.parse(await fs.readFile(path.join(f.paths.build, 'storage-migration.json'), 'utf8'));
    await verifyRuntimeInventory(f.source, release);
    await expect(fs.stat(path.join(f.paths.stable, 'active.json'))).rejects.toMatchObject({ code: 'ENOENT' });
    const result = await prepareHermesRuntimeStorage(f.paths, policy, { preflight });
    expect(result.migratedStable).toBe(true);
    expect(JSON.parse(await fs.readFile(path.join(f.paths.stable, 'active.json'), 'utf8')).slot).toBe(journal.targetSlot);
  });
  it('resumes a known partially copied file after interruption without touching the signed source', async () => {
    const f = await fixture(), copy = fs.copyFile.bind(fs); let injected = false;
    vi.spyOn(fs, 'copyFile').mockImplementation(async (source, destination, mode) => {
      if (!injected) { injected = true; await fs.writeFile(destination, ''); throw Error('copy interrupted'); }
      return copy(source, destination, mode);
    });
    await expect(prepareHermesRuntimeStorage(f.paths, policy, { preflight })).rejects.toThrow('copy interrupted');
    await verifyRuntimeInventory(f.source, release); vi.restoreAllMocks();
    expect((await prepareHermesRuntimeStorage(f.paths, policy, { preflight })).migratedStable).toBe(true);
  });
  it('does not commit if preflight modified the immutable candidate', async () => {
    const f = await fixture();
    await expect(prepareHermesRuntimeStorage(f.paths, policy, { preflight: async runtime => { await fs.writeFile(path.join(runtime.root, 'runtime/python.py'), 'changed'); } })).rejects.toThrow();
    await verifyRuntimeInventory(f.source, release);
    await expect(fs.stat(path.join(f.paths.stable, 'active.json'))).rejects.toMatchObject({ code: 'ENOENT' });
  });
  it('never replaces a target selection created during atomic publication or cleans its legacy source', async () => {
    const f = await fixture(), target = path.join(f.paths.stable, 'active.json');
    const other = JSON.stringify({ schema: 1, slot: randomUUID(), releaseId: 'another-selected-runtime' });
    const link = fs.link.bind(fs); let raced = false;
    vi.spyOn(fs, 'link').mockImplementation(async (source, destination) => {
      if (destination === target) { raced = true; await fs.writeFile(target, other, { flag: 'wx' }); }
      return link(source, destination);
    });
    await expect(prepareHermesRuntimeStorage(f.paths, policy, { preflight })).rejects.toThrow('HERMES_RUNTIME_MIGRATION_CHANGED');
    expect(raced).toBe(true);
    expect(await fs.readFile(target, 'utf8')).toBe(other);
    expect(await fs.readFile(path.join(f.paths.legacyStable, 'active.json'), 'utf8')).toContain(f.slot);
    await verifyRuntimeInventory(f.source, release);
    expect((await fs.readdir(f.paths.build)).filter(name => name.startsWith('selection-'))).toEqual([]);
  });
  it('does not publish or clean the old source when its selection changes during preflight', async () => {
    const f = await fixture(), oldPointer = path.join(f.paths.legacyStable, 'active.json');
    const other = JSON.stringify({ schema: 1, slot: randomUUID(), releaseId: 'another-legacy-runtime' });
    await expect(prepareHermesRuntimeStorage(f.paths, policy, { preflight: async runtime => {
      await preflight(runtime); await fs.writeFile(oldPointer, other);
    } })).rejects.toThrow('HERMES_RUNTIME_MIGRATION_CHANGED');
    expect(await fs.readFile(oldPointer, 'utf8')).toBe(other);
    await verifyRuntimeInventory(f.source, release);
    await expect(fs.stat(path.join(f.paths.stable, 'active.json'))).rejects.toMatchObject({ code: 'ENOENT' });
  });
  it('prioritizes an existing new-store selection and never inspects or overwrites the legacy stable payload', async () => {
    const f = await fixture(false); await prepareHermesRuntimeStorage(f.paths, policy);
    const active = JSON.stringify({ schema: 1, slot: randomUUID(), releaseId: data.releaseId });
    await fs.writeFile(path.join(f.paths.stable, 'active.json'), active);
    await fs.mkdir(f.paths.legacyStable); await fs.writeFile(path.join(f.paths.legacyStable, 'active.json'), 'malformed');
    expect((await prepareHermesRuntimeStorage(f.paths, policy)).migratedStable).toBe(false);
    expect(await fs.readFile(path.join(f.paths.stable, 'active.json'), 'utf8')).toBe(active);
  });
  it('detects but never relocates locally authenticated builds; explicit acknowledgement follows the exact old selector', async () => {
    const f = await fixture(false); await fs.mkdir(f.paths.legacyOfficial);
    const selection = JSON.stringify({ schema: 1, slot: randomUUID() }); await fs.writeFile(path.join(f.paths.legacyOfficial, 'active.json'), selection);
    expect((await prepareHermesRuntimeStorage(f.paths, policy)).legacyOfficialSelected).toBe(true);
    await acknowledgeLegacyOfficialSelection(f.paths);
    expect((await prepareHermesRuntimeStorage(f.paths, policy)).legacyOfficialSelected).toBe(false);
    expect(await fs.readFile(path.join(f.paths.legacyOfficial, 'active.json'), 'utf8')).toBe(selection);
    await fs.writeFile(path.join(f.paths.legacyOfficial, 'active.json'), JSON.stringify({ schema: 1, slot: randomUUID() }));
    expect((await prepareHermesRuntimeStorage(f.paths, policy)).legacyOfficialSelected).toBe(true);
    await fs.writeFile(path.join(f.paths.official, 'active.json'), JSON.stringify({ schema: 1, slot: randomUUID() }));
    expect((await prepareHermesRuntimeStorage(f.paths, policy)).legacyOfficialSelected).toBe(false);
  });
  it('refuses unowned nonempty companions and linked ancestors instead of using the C-drive legacy location', async () => {
    const f = await fixture(false); await fs.mkdir(f.paths.root); await fs.writeFile(path.join(f.paths.root, 'personal.txt'), 'keep');
    await expect(prepareHermesRuntimeStorage(f.paths, policy)).rejects.toThrow('HERMES_RUNTIME_STORAGE_UNOWNED');
    expect(await fs.readFile(path.join(f.paths.root, 'personal.txt'), 'utf8')).toBe('keep');
    const linked = await fixture(false), other = path.join(linked.root, 'outside'); await fs.mkdir(other);
    await fs.symlink(other, linked.paths.root, 'junction');
    await expect(prepareHermesRuntimeStorage(linked.paths, policy)).rejects.toThrow('HERMES_RUNTIME_STORAGE_INVALID');
    expect(await fs.readdir(other)).toEqual([]);
  });
  it('reports a non-writable installation location with no fallback store or user data changes', async () => {
    const f = await fixture(false), open = fs.open.bind(fs);
    vi.spyOn(fs, 'open').mockImplementation(async (file, flags, mode) => {
      if (String(file).includes('write-check-')) throw Object.assign(Error('denied'), { code: 'EACCES' });
      return open(file, flags, mode);
    });
    await expect(prepareHermesRuntimeStorage(f.paths, policy)).rejects.toThrow('HERMES_RUNTIME_LOCATION_NOT_WRITABLE');
    await expect(fs.stat(f.paths.legacyStable)).rejects.toMatchObject({ code: 'ENOENT' });
    expect(await fs.readFile(f.privateFile, 'utf8')).toBe('must remain exact');
  });
});
