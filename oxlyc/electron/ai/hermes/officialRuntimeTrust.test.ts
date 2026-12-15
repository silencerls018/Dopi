import { afterEach, describe, expect, it } from 'vitest';
import { promises as fs } from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import { createCipheriv, createDecipheriv, randomBytes, randomUUID } from 'node:crypto';
import { OfficialRuntimeTrust, assertOfficialVerifiedRelease } from './officialRuntimeTrust';
import { selectPortableRuntime, getSelectedPortableRuntime } from './portableRuntimeBinding';

const roots: string[] = [];
afterEach(async () => {
  selectPortableRuntime(undefined);
  for (const root of roots.splice(0)) await fs.rm(root, { recursive: true, force: true });
});
const runtime = { python: 'python/python.exe', bootstrap: 'bootstrap.py', worker: 'worker.py', repo: 'repo', sitePackages: 'site', desktop: 'desktop' };
const identity = { version: '0.22.6', sha: 'a'.repeat(40), tagName: 'v0.22.6' };
function protectedStorage() {
  const key = randomBytes(32);
  function seal(value: string) {
    const iv = randomBytes(12), cipher = createCipheriv('aes-256-gcm', key, iv);
    const payload = Buffer.concat([cipher.update(value, 'utf8'), cipher.final()]);
    return Buffer.concat([iv, cipher.getAuthTag(), payload]);
  }
  return {
    legacyKey: () => seal('dopi-hermes-official-key/v1:' + randomBytes(32).toString('base64')),
    isAsyncEncryptionAvailable: async () => true,
    encryptStringAsync: async (value: string) => seal(value),
    async decryptStringAsync(value: Buffer) {
      const decipher = createDecipheriv('aes-256-gcm', key, value.subarray(0, 12));
      decipher.setAuthTag(value.subarray(12, 28));
      const result = Buffer.concat([decipher.update(value.subarray(28)), decipher.final()]).toString('utf8');
      return { result, shouldReEncrypt: false };
    },
  };
}
async function fixture() {
  const directory = await fs.mkdtemp(path.join(os.tmpdir(), 'official-trust-test-')); roots.push(directory);
  const versionDirectory = path.join(directory, 'versions', randomUUID()), payload = path.join(versionDirectory, 'payload');
  for (const file of ['python/python.exe', 'bootstrap.py', 'worker.py', 'repo/hermes.py', 'site/dependency.py', 'desktop/index.html', 'desktop/oxlyc-build.json']) {
    await fs.mkdir(path.dirname(path.join(payload, file)), { recursive: true });
    await fs.writeFile(path.join(payload, file), `fixture:${file}`);
  }
  const storage = protectedStorage(), trust = new OfficialRuntimeTrust(directory, { storage: async () => storage });
  return { directory, versionDirectory, payload, storage, trust, receipt: path.join(versionDirectory, 'receipt.json') };
}
describe('locally built official runtime admission', () => {
  it('requires the complete upstream Webapp before selecting an updated official v1 runtime', async () => {
    const f = await fixture(), v1 = { ...identity, version: '1.0.0', tagName: 'v1.0.0' };
    const root = path.join(f.payload, runtime.desktop, 'webapp');
    await fs.mkdir(path.join(root, 'assets'), { recursive: true });
    await fs.writeFile(path.join(root, 'index.html'), '<script src="./assets/entry.js"></script>');
    await fs.writeFile(path.join(root, 'hermes-build.json'), JSON.stringify({ schema: 1, product: 'webapp', outputHash: 'b'.repeat(64) }));
    await expect(f.trust.create(f.versionDirectory, v1, runtime)).rejects.toThrow('MISSING_OFFICIAL_WEBAPP');
    await fs.writeFile(path.join(root, 'assets', 'entry.js'), 'export {}');
    const installed = await f.trust.create(f.versionDirectory, v1, runtime);
    expect((await f.trust.load(f.versionDirectory)).release.hermes.version).toBe('1.0.0');
    selectPortableRuntime(installed);
    expect(getSelectedPortableRuntime()?.desktop).toBe(path.join(f.payload, runtime.desktop));
  });
  it('binds a branded release to its verified root and slot at the process boundary', async () => {
    const f = await fixture(), installed = await f.trust.create(f.versionDirectory, identity, runtime);
    expect(() => selectPortableRuntime({ ...installed, root: path.join(f.directory, 'other') })).toThrow('目录与本机校验记录不一致');
    expect(() => selectPortableRuntime({ ...installed, slot: randomUUID() })).toThrow('目录与本机校验记录不一致');
    expect(() => selectPortableRuntime({ ...installed, release: { ...installed.release } })).toThrow('OFFICIAL_RUNTIME_NOT_VERIFIED');
    selectPortableRuntime(installed);
    expect(getSelectedPortableRuntime()?.python).toBe(path.join(f.payload, runtime.python));
  });
  it('seals the full tree and verifies it again using encrypted local state after a new process instance', async () => {
    const f = await fixture(), installed = await f.trust.create(f.versionDirectory, identity, runtime);
    expect(() => assertOfficialVerifiedRelease(installed.release)).not.toThrow();
    expect(Object.isFrozen(installed)).toBe(true);
    expect(Object.isFrozen(installed.release.runtime)).toBe(true);
    const loaded = await new OfficialRuntimeTrust(f.directory, { storage: async () => f.storage }).load(f.versionDirectory);
    expect(loaded).toEqual(installed);
    expect(() => assertOfficialVerifiedRelease(JSON.parse(JSON.stringify(loaded.release)))).toThrow('OFFICIAL_RUNTIME_NOT_VERIFIED');
    const bytes = await fs.readFile(path.join(f.directory, 'local-build-key.bin'));
    expect(bytes.includes(Buffer.from('dopi-hermes-official-key'))).toBe(false);
    await expect(f.trust.create(f.versionDirectory, identity, runtime)).rejects.toMatchObject({ code: 'EEXIST' });
  });
  it.each(['modified', 'missing', 'extra file', 'extra empty directory'])('rejects %s payload on fresh admission', async change => {
    const f = await fixture(); await f.trust.create(f.versionDirectory, identity, runtime);
    if (change === 'modified') await fs.writeFile(path.join(f.payload, 'bootstrap.py'), 'altered source');
    if (change === 'missing') await fs.unlink(path.join(f.payload, 'bootstrap.py'));
    if (change === 'extra file') await fs.writeFile(path.join(f.payload, 'injected.py'), 'altered source');
    if (change === 'extra empty directory') await fs.mkdir(path.join(f.payload, 'injected'));
    await expect(f.trust.load(f.versionDirectory)).rejects.toThrow('OFFICIAL_INVENTORY_MISMATCH');
  });
  it.each(['identity', 'root', 'runtime', 'files', 'schema'])('rejects unauthenticated %s receipt edits before trusting its paths', async change => {
    const f = await fixture(); await f.trust.create(f.versionDirectory, identity, runtime);
    const envelope = JSON.parse(await fs.readFile(f.receipt, 'utf8')), receipt = JSON.parse(envelope.payload);
    receipt[change] = 'tampered'; envelope.payload = JSON.stringify(receipt);
    await fs.writeFile(f.receipt, JSON.stringify(envelope));
    await expect(f.trust.load(f.versionDirectory)).rejects.toThrow('OFFICIAL_RECEIPT_AUTH_FAILED');
  });
  it('rejects copied receipts in another valid UUID slot', async () => {
    const f = await fixture(); await f.trust.create(f.versionDirectory, identity, runtime);
    const other = path.join(f.directory, 'versions', randomUUID()); await fs.cp(f.versionDirectory, other, { recursive: true });
    await expect(f.trust.load(other)).rejects.toThrow('OFFICIAL_RECEIPT_INVALID');
  });
  it('authenticates the identity for explicit recovery without admitting damaged payload bytes', async () => {
    const f = await fixture(); await f.trust.create(f.versionDirectory, identity, runtime);
    await fs.unlink(path.join(f.payload, 'bootstrap.py'));
    const recover = await f.trust.readIdentity(f.versionDirectory);
    expect(recover).toEqual(identity);
    expect(Object.isFrozen(recover)).toBe(true);
    expect(() => assertOfficialVerifiedRelease(recover)).toThrow('OFFICIAL_RUNTIME_NOT_VERIFIED');
    await expect(f.trust.load(f.versionDirectory)).rejects.toThrow('OFFICIAL_INVENTORY_MISMATCH');
    await fs.rm(f.payload, { recursive: true });
    expect(await f.trust.readIdentity(f.versionDirectory)).toEqual(identity);
    await expect(f.trust.load(f.versionDirectory)).rejects.toMatchObject({ code: 'ENOENT' });
  });
  it('never trusts unauthenticated repair metadata when the payload is absent', async () => {
    const f = await fixture(); await f.trust.create(f.versionDirectory, identity, runtime);
    await fs.rm(f.payload, { recursive: true });
    const envelope = JSON.parse(await fs.readFile(f.receipt, 'utf8'));
    const data = JSON.parse(envelope.payload); data.identity.sha = 'b'.repeat(40); envelope.payload = JSON.stringify(data);
    await fs.writeFile(f.receipt, JSON.stringify(envelope));
    await expect(f.trust.readIdentity(f.versionDirectory)).rejects.toThrow('OFFICIAL_RECEIPT_AUTH_FAILED');
  });
  it('does not generate a replacement key for an existing receipt', async () => {
    const f = await fixture(); await f.trust.create(f.versionDirectory, identity, runtime);
    await fs.unlink(path.join(f.directory, 'local-build-key.bin'));
    await expect(f.trust.load(f.versionDirectory)).rejects.toMatchObject({ code: 'ENOENT' });
    await expect(fs.stat(path.join(f.directory, 'local-build-key.bin'))).rejects.toMatchObject({ code: 'ENOENT' });
  });
  it('keeps an existing v1 key and its receipt across a storage interruption and retry', async () => {
    const f = await fixture(), file = path.join(f.directory, 'local-build-key.bin');
    const original = f.storage.legacyKey();
    await fs.writeFile(file, original);
    const storage = {
      ...f.storage,
      encryptStringAsync: async () => { throw Error('unexpected replacement'); },
      decryptStringAsync: async (bytes: Buffer) => ({ ...await f.storage.decryptStringAsync(bytes), shouldReEncrypt: true }),
    };
    const trust = new OfficialRuntimeTrust(f.directory, { storage: async () => storage });
    const installed = await trust.create(f.versionDirectory, identity, runtime);
    const receipt = await fs.readFile(f.receipt);
    for (const error of [Error('safeStorage.decryptStringAsync is temporarily unavailable.'), { isTemporarilyUnavailable: true }]) {
      const locked = new OfficialRuntimeTrust(f.directory, { storage: async () => ({
        ...storage, decryptStringAsync: async () => { throw error; },
      }) });
      await expect(locked.load(f.versionDirectory)).rejects.toThrow('OFFICIAL_SECURE_STORAGE_UNAVAILABLE');
    }
    expect(await trust.load(f.versionDirectory)).toEqual(installed);
    expect(await fs.readFile(file)).toEqual(original);
    expect(await fs.readFile(f.receipt)).toEqual(receipt);
  });
  it('fails closed on unavailable encryption, initialization failure and plaintext fallback', async () => {
    const f = await fixture();
    for (const storage of [
      { ...f.storage, isAsyncEncryptionAvailable: async () => false },
      { ...f.storage, isAsyncEncryptionAvailable: async () => { throw Error('keyring unavailable'); } },
      { ...f.storage, getSelectedStorageBackend: () => 'basic_text' as const },
      { ...f.storage, encryptStringAsync: async () => { throw Error('keyring unavailable'); } },
    ]) {
      await expect(new OfficialRuntimeTrust(f.directory, { storage: async () => storage }).create(f.versionDirectory, identity, runtime)).rejects.toThrow('OFFICIAL_SECURE_STORAGE_UNAVAILABLE');
    }
    await expect(fs.stat(path.join(f.directory, 'local-build-key.bin'))).rejects.toMatchObject({ code: 'ENOENT' });
    await expect(fs.stat(f.receipt)).rejects.toMatchObject({ code: 'ENOENT' });
  });
  it('rejects corrupted key bytes', async () => {
    const f = await fixture(); await f.trust.create(f.versionDirectory, identity, runtime);
    await fs.writeFile(path.join(f.directory, 'local-build-key.bin'), 'plaintext key');
    await expect(f.trust.load(f.versionDirectory)).rejects.toThrow('OFFICIAL_KEY_INVALID');
  });
  it('rejects payload hardlinks and receipt hardlinks', async () => {
    const f = await fixture();
    const alias = path.join(f.payload, 'hardlink.py'); await fs.link(path.join(f.payload, 'bootstrap.py'), alias);
    await expect(f.trust.create(f.versionDirectory, identity, runtime)).rejects.toThrow('OFFICIAL_UNSAFE_FILE');
    await fs.unlink(alias); await f.trust.create(f.versionDirectory, identity, runtime);
    await fs.link(f.receipt, path.join(f.directory, 'receipt-copy.json'));
    await expect(f.trust.load(f.versionDirectory)).rejects.toThrow('OFFICIAL_UNSAFE_FILE');
  });
  it('rejects directory junctions without traversing external contents', async () => {
    const f = await fixture(), external = await fs.mkdtemp(path.join(os.tmpdir(), 'official-trust-external-')); roots.push(external);
    await fs.symlink(external, path.join(f.payload, 'junction'), process.platform === 'win32' ? 'junction' : 'dir');
    await expect(f.trust.create(f.versionDirectory, identity, runtime)).rejects.toThrow('OFFICIAL_UNSAFE_FILE');
  });
  it('rejects arbitrary slots, escaping runtime paths and incomplete entrypoints', async () => {
    const f = await fixture();
    await expect(f.trust.create(f.directory, identity, runtime)).rejects.toThrow('OFFICIAL_SLOT_INVALID');
    await expect(f.trust.create(f.versionDirectory, identity, { ...runtime, bootstrap: '../escape.py' })).rejects.toThrow('OFFICIAL_RUNTIME_PATHS_INVALID');
    await expect(f.trust.create(f.versionDirectory, identity, { ...runtime, bootstrap: 'absent.py' })).rejects.toThrow('OFFICIAL_RUNTIME_PATHS_INVALID');
  });
  it('does not create a receipt when cancelled', async () => {
    const f = await fixture(), controller = new AbortController(); controller.abort();
    await expect(f.trust.create(f.versionDirectory, identity, runtime, controller.signal)).rejects.toThrow();
    await expect(fs.stat(f.receipt)).rejects.toMatchObject({ code: 'ENOENT' });
  });
});
