import { createHash, createPublicKey, verify } from 'node:crypto';
import { asciiControl } from '../../../shared/textCharacters';

export class PortableRuntimeError extends Error {
  constructor(readonly code: string, detail = '') { super(detail ? `${code}: ${detail}` : code); this.name = 'PortableRuntimeError'; }
}
export function fail(code: string, detail = ''): never { throw new PortableRuntimeError(code, detail); }

export type PortableLimits = { maxPayloadBytes: number; maxArchiveBytes: number; maxUnpackedBytes: number; maxFiles: number; maxTarOverheadBytes: number };
export const DEFAULT_LIMITS: Readonly<PortableLimits> = Object.freeze({ maxPayloadBytes: 12 * 1024 ** 2, maxArchiveBytes: 8 * 1024 ** 3,
  maxUnpackedBytes: 16 * 1024 ** 3, maxFiles: 100_000, maxTarOverheadBytes: 128 * 1024 ** 2 });
export type ReleasePolicy = { publicKeyPem: string; appVersion: string; platform: string; arch: string; allowedOrigins: ReadonlySet<string>;
  /** The first sequence signed by the successor also ends the original key's authority. */
  successor?: { publicKeyPem: string; firstSequence: number; allowedOrigins: ReadonlySet<string> };
  fixedReleaseId?: string; minimumSequence?: number; limits?: Partial<PortableLimits> };
export type RuntimePaths = { python: string; bootstrap: string; worker: string; repo: string; sitePackages: string; desktop: string };
export type ReleaseData = { schema: 'dopi-hermes-release/v1'; releaseId: string; sequence: number; hermes: { version: string; sha: string };
  platform: 'win32'; arch: 'x64'; minimumAppVersion: string; createdAt: string;
  archive: { url: string; format: 'tar.gz'; size: number; sha256: string; unpackedSize: number }; runtime: RuntimePaths;
  files: Record<string, { size: number; sha256: string }> };
declare const verified: unique symbol;
export type VerifiedRelease = Readonly<ReleaseData> & { readonly [verified]: true };
const admissions = new WeakSet<object>();
export function assertVerifiedRelease(value: VerifiedRelease): void { if (!admissions.has(value)) fail('RELEASE_NOT_VERIFIED'); }
export function limitsFor(overrides?: Partial<PortableLimits>): PortableLimits {
  const limits = { ...DEFAULT_LIMITS, ...overrides };
  for (const value of Object.values(limits)) if (!Number.isSafeInteger(value) || value < 1) fail('INVALID_LIMITS');
  return limits;
}
const object = (value: unknown): value is Record<string, unknown> => Boolean(value) && typeof value === 'object' && !Array.isArray(value)
  && [Object.prototype, null].includes(Object.getPrototypeOf(value));
function fields(value: unknown, keys: string[], code: string): asserts value is Record<string, unknown> {
  if (!object(value) || Object.keys(value).length !== keys.length || keys.some(key => !Object.hasOwn(value, key))) fail(code);
}
function integer(value: unknown, min: number, max: number): value is number { return Number.isSafeInteger(value) && Number(value) >= min && Number(value) <= max; }
const digest = (value: unknown): value is string => typeof value === 'string' && /^[a-f0-9]{64}$/.test(value);
export function safeRelativePath(value: unknown): value is string {
  return typeof value === 'string' && value.length > 0 && Buffer.byteLength(value) <= 4096
    && !asciiControl.test(value) && !/[\\:<>"|?*]/.test(value)
    && value.split('/').every(part => part.length > 0 && part.length <= 255 && part !== '.' && part !== '..'
      && !/[. ]$/.test(part) && !/^(?:con|prn|aux|nul|com[1-9¹²³]|lpt[1-9¹²³])(?:\.|$)/i.test(part));
}
export function trustedHttpsUrl(value: string, origins: ReadonlySet<string>): URL {
  let url: URL; try { url = new URL(value); } catch { return fail('UNTRUSTED_DOWNLOAD_URL'); }
  if (url.protocol !== 'https:' || url.username || url.password || url.hash || !origins.has(url.origin)) fail('UNTRUSTED_DOWNLOAD_URL');
  return url;
}
function version(value: unknown): number[] {
  if (typeof value !== 'string' || !/^\d+\.\d+\.\d+$/.test(value)) fail('INVALID_VERSION');
  const parts = value.split('.').map(Number);
  if (parts.some(part => !Number.isSafeInteger(part))) fail('INVALID_VERSION');
  return parts;
}
function older(app: string, minimum: string): boolean {
  const a = version(app), b = version(minimum);
  for (let i = 0; i < 3; i++) if (a[i] !== b[i]) return a[i] < b[i];
  return false;
}
function base64(value: unknown, maximum: number): Buffer {
  if (typeof value !== 'string' || !value.length || value.length > Math.ceil(maximum / 3) * 4
    || !/^[A-Za-z0-9+/]*={0,2}$/.test(value)) fail('INVALID_SIGNATURE_ENCODING');
  const bytes = Buffer.from(value, 'base64');
  if (bytes.length > maximum || bytes.toString('base64') !== value) fail('INVALID_SIGNATURE_ENCODING');
  return bytes;
}
export function releaseDirectories(files: Record<string, { size: number; sha256: string }>): Set<string> {
  const directories = new Set<string>();
  for (const name of Object.keys(files)) {
    const pieces = name.split('/');
    for (let n = 1; n < pieces.length; n++) directories.add(pieces.slice(0, n).join('/'));
  }
  return directories;
}
function validateFileTree(files: Record<string, unknown>, limits: PortableLimits): number {
  const keys = Object.keys(files);
  if (!keys.length || keys.length > limits.maxFiles) fail('INVALID_FILE_INVENTORY');
  const seen = new Map<string, { name: string; directory: boolean }>();
  let total = 0;
  for (const name of keys) {
    if (!safeRelativePath(name)) fail('UNSAFE_PAYLOAD_PATH', name);
    const parts = name.split('/');
    for (let n = 1; n <= parts.length; n++) {
      const prefix = parts.slice(0, n).join('/'), folded = prefix.normalize('NFC').toUpperCase(), directory = n < parts.length;
      const previous = seen.get(folded);
      if (previous && (previous.name !== prefix || previous.directory !== directory)) fail('AMBIGUOUS_PAYLOAD_PATH', name);
      seen.set(folded, { name: prefix, directory });
    }
    const file = files[name]; fields(file, ['size', 'sha256'], 'INVALID_FILE_INVENTORY');
    if (!integer(file.size, 0, limits.maxUnpackedBytes) || !digest(file.sha256)) fail('INVALID_FILE_INVENTORY', name);
    total += file.size;
    if (!Number.isSafeInteger(total) || total > limits.maxUnpackedBytes) fail('UNPACKED_SIZE_LIMIT');
  }
  return total;
}
function readSigner(pem: string) {
  if (typeof pem !== 'string' || pem.length > 1024 || !pem.startsWith('-----BEGIN PUBLIC KEY-----')) fail('INVALID_TRUST_KEY');
  let key; try { key = createPublicKey(pem); } catch { fail('INVALID_TRUST_KEY'); }
  if (key.asymmetricKeyType !== 'ed25519') fail('INVALID_TRUST_KEY');
  return { key, keyId: createHash('sha256').update(key.export({ type: 'spki', format: 'der' })).digest('hex').slice(0, 16) };
}

export function verifyReleaseEnvelope(input: unknown, policy: ReleasePolicy): VerifiedRelease {
  const limits = limitsFor(policy.limits);
  if (typeof input === 'string' || Buffer.isBuffer(input) || input instanceof Uint8Array) {
    if (Buffer.byteLength(input) > Math.ceil(limits.maxPayloadBytes / 3) * 4 + 1024) fail('MANIFEST_SIZE_LIMIT');
    try { input = JSON.parse(typeof input === 'string' ? input : new TextDecoder('utf-8', { fatal: true }).decode(input)); }
    catch { fail('INVALID_RELEASE_ENVELOPE'); }
  }
  fields(input, ['keyId', 'payload', 'signature'], 'INVALID_RELEASE_ENVELOPE');
  const original = readSigner(policy.publicKeyPem);
  const successor = policy.successor;
  if (successor && !integer(successor.firstSequence, 2, Number.MAX_SAFE_INTEGER)) fail('INVALID_RELEASE_SEQUENCE');
  const useSuccessor = input.keyId !== original.keyId;
  const signer = useSuccessor && successor ? readSigner(successor.publicKeyPem) : original;
  if (input.keyId !== signer.keyId) fail('RELEASE_KEY_MISMATCH');
  const bytes = base64(input.payload, limits.maxPayloadBytes), signature = base64(input.signature, 64);
  if (signature.length !== 64 || !verify(null, bytes, signer.key, signature)) fail('RELEASE_SIGNATURE_INVALID');
  let data: unknown;
  try { data = JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(bytes)); } catch { fail('INVALID_RELEASE_PAYLOAD'); }
  fields(data, ['schema', 'releaseId', 'sequence', 'hermes', 'platform', 'arch', 'minimumAppVersion', 'createdAt', 'archive', 'runtime', 'files'], 'INVALID_RELEASE_PAYLOAD');
  if (data.schema !== 'dopi-hermes-release/v1' || typeof data.releaseId !== 'string' || !/^[a-zA-Z0-9][a-zA-Z0-9.-]{0,100}$/.test(data.releaseId)) fail('INVALID_RELEASE_PAYLOAD');
  if (policy.fixedReleaseId !== undefined && data.releaseId !== policy.fixedReleaseId) fail('RELEASE_ID_MISMATCH');
  if (!integer(data.sequence, 1, Number.MAX_SAFE_INTEGER)) fail('INVALID_RELEASE_SEQUENCE');
  if (successor && (data.sequence >= successor.firstSequence) !== useSuccessor) fail('RELEASE_KEY_SEQUENCE_MISMATCH');
  if (policy.minimumSequence !== undefined && !integer(policy.minimumSequence, 1, Number.MAX_SAFE_INTEGER)) fail('INVALID_RELEASE_SEQUENCE');
  if (data.sequence < (policy.minimumSequence ?? 1)) fail('RELEASE_ROLLBACK_REJECTED');
  if (data.platform !== 'win32' || data.arch !== 'x64' || data.platform !== policy.platform || data.arch !== policy.arch) fail('RELEASE_PLATFORM_MISMATCH');
  version(data.minimumAppVersion);
  if (older(policy.appVersion, data.minimumAppVersion as string)) fail('APP_UPDATE_REQUIRED');
  if (typeof data.createdAt !== 'string' || !Number.isFinite(Date.parse(data.createdAt)) || new Date(data.createdAt).toISOString() !== data.createdAt) fail('INVALID_RELEASE_DATE');
  fields(data.hermes, ['version', 'sha'], 'INVALID_HERMES_VERSION'); version(data.hermes.version);
  if (typeof data.hermes.sha !== 'string' || !/^[a-f0-9]{40}$/.test(data.hermes.sha)) fail('INVALID_HERMES_VERSION');
  fields(data.archive, ['url', 'format', 'size', 'sha256', 'unpackedSize'], 'INVALID_ARCHIVE');
  if (data.archive.format !== 'tar.gz' || typeof data.archive.url !== 'string' || !digest(data.archive.sha256)
    || !integer(data.archive.size, 1, limits.maxArchiveBytes) || !integer(data.archive.unpackedSize, 1, limits.maxUnpackedBytes)) fail('INVALID_ARCHIVE');
  trustedHttpsUrl(data.archive.url, useSuccessor && successor ? successor.allowedOrigins : policy.allowedOrigins);
  if (!object(data.files)) fail('INVALID_FILE_INVENTORY');
  if (validateFileTree(data.files, limits) !== data.archive.unpackedSize) fail('UNPACKED_SIZE_MISMATCH');
  fields(data.runtime, ['python', 'bootstrap', 'worker', 'repo', 'sitePackages', 'desktop'], 'INVALID_RUNTIME_PATHS');
  const directories = releaseDirectories(data.files as ReleaseData['files']);
  for (const name of ['python', 'bootstrap', 'worker']) {
    const file = data.runtime[name]; if (!safeRelativePath(file) || !Object.hasOwn(data.files, file)) fail('INVALID_RUNTIME_PATHS', name);
  }
  for (const name of ['repo', 'sitePackages', 'desktop']) {
    const directory = data.runtime[name]; if (!safeRelativePath(directory) || !directories.has(directory)) fail('INVALID_RUNTIME_PATHS', name);
  }
  for (const name of ['manifest.json', `${data.runtime.desktop}/index.html`, `${data.runtime.desktop}/oxlyc-build.json`]) {
    if (!Object.hasOwn(data.files, name)) fail('INVALID_RUNTIME_PATHS', name);
  }
  const stamp = data.files[`${data.runtime.desktop}/oxlyc-build.json`] as { size: number };
  if (stamp.size > 65536) fail('DESKTOP_STAMP_SIZE_LIMIT');
  Object.freeze(data.hermes); Object.freeze(data.archive); Object.freeze(data.runtime);
  Object.values(data.files).forEach(Object.freeze); Object.freeze(data.files); Object.freeze(data);
  admissions.add(data);
  return data as unknown as VerifiedRelease;
}
