import fs from 'node:fs';
import path from 'node:path';
import { randomUUID } from 'node:crypto';
import { setImmediate as yieldToMain } from 'node:timers/promises';
import { verifiedBundledSkillData } from './bundledSkillIntegrity';

type BundleFile = { path: string; sha256: string; previousSha256?: string | string[] };
type VerifiedManifest = { bytes: Buffer; files: BundleFile[] };
type PayloadFile = { relative: string; data: Buffer; previousSha256?: BundleFile['previousSha256'] };

// Cache only the small manifest, never the image payloads. An application
// restart or a changed manifest requires a complete verification again.
const verifiedManifests = new Map<string, VerifiedManifest>();

function bundleSource(sourceDir: string, provenance: string) {
  if (!/^[a-z0-9-]+$/.test(provenance)) throw new Error('Invalid skill bundle name');
  return path.resolve(sourceDir);
}

function bundleManifest(source: string, manifestBytes: Buffer, name: string) {
  const previous = verifiedManifests.get(source);
  const cached = previous?.bytes.equals(manifestBytes) ? previous : undefined;
  const files = cached?.files ?? readManifest(manifestBytes, name);
  return { files, cached, markVerified: () => verifiedManifests.set(source, { bytes: manifestBytes, files }) };
}

function verifiedFile(entry: BundleFile, bytes: Buffer, name: string): PayloadFile {
  const data = verifiedBundledSkillData(bytes, entry.sha256);
  if (!data) throw new Error(`${name}技能资源校验失败：${entry.path}`);
  return { relative: entry.path, data, previousSha256: entry.previousSha256 };
}

function prepareBundle(sourceDir: string, home: string, provenance: string, name: string) {
  const source = bundleSource(sourceDir, provenance);
  const manifestBytes = fs.readFileSync(path.join(source, 'SOURCE.json'));
  const { files, cached, markVerified } = bundleManifest(source, manifestBytes, name);
  // On a new bundle version, verify everything before writing anything. On
  // subsequent calls, still repair missing files, validating each repair.
  const payload = files.filter(entry =>
    !cached || !fs.existsSync(path.join(home, entry.path)) || entry.previousSha256 && isOldBundleFile(path.join(home, entry.path), home, entry.previousSha256)
  ).map(entry => verifiedFile(entry, fs.readFileSync(path.join(source, entry.path)), name));
  const manifestTarget = `${provenance}-source.json`;
  if (!fs.existsSync(path.join(home, manifestTarget))) payload.push({ relative: manifestTarget, data: manifestBytes });
  const licenseTarget = `${provenance}-LICENSE`;
  if (!cached || !fs.existsSync(path.join(home, licenseTarget))) {
    payload.push({ relative: licenseTarget, data: fs.readFileSync(path.join(source, 'LICENSE')) });
  }
  return { payload, markVerified };
}

/** Drain every in-flight operation before retry, cancellation or staging cleanup. */
async function forBundleFiles<T>(items: T[], signal: AbortSignal, visit: (entry: T) => Promise<void>) {
  let next = 0;
  let failed = false;
  async function run() {
    try {
      while (!failed && next < items.length) {
        signal.throwIfAborted();
        await visit(items[next++]);
      }
    } catch (error) {
      failed = true;
      throw error;
    }
  }
  const results = await Promise.allSettled(Array.from({ length: Math.min(4, items.length) }, run));
  signal.throwIfAborted();
  const failure = results.find(result => result.status === 'rejected');
  if (failure) throw failure.reason;
}

/** Preverify the bundled source on existing profiles too, without touching
 * user files. Only a new profile needs its payload retained until publication. */
export async function installFreshBundledSkills(
  sourceDir: string, home: string, provenance: string, name: string, signal: AbortSignal,
): Promise<void> {
  signal.throwIfAborted();
  const source = bundleSource(sourceDir, provenance);
  const manifestBytes = await fs.promises.readFile(path.join(source, 'SOURCE.json'), { signal });
  signal.throwIfAborted();
  const { files, cached, markVerified } = bundleManifest(source, manifestBytes, name);
  const profileExists = () => !!fs.lstatSync(home, { throwIfNoEntry: false });
  const existing = profileExists();
  if (existing && cached) return;
  const payload: PayloadFile[] = [];
  await forBundleFiles(files, signal, async entry => {
    const bytes = await fs.promises.readFile(path.join(source, entry.path), { signal });
    signal.throwIfAborted();
    const file = verifiedFile(entry, bytes, name);
    if (!existing) payload.push(file);
    // Even cached archive reads can settle immediately. Yield between groups
    // of hashes so the Electron main loop remains available for UI requests.
    await yieldToMain();
  });
  const license = await fs.promises.readFile(path.join(source, 'LICENSE'), { signal });
  signal.throwIfAborted();
  if (existing || profileExists()) {
    markVerified();
    return;
  }
  payload.push({ relative: `${provenance}-source.json`, data: manifestBytes }, { relative: `${provenance}-LICENSE`, data: license });
  await fs.promises.mkdir(path.dirname(home), { recursive: true });
  signal.throwIfAborted();
  const stage = await fs.promises.mkdtemp(path.join(path.dirname(home), '.oxlyc-install-'));
  let published = false;
  try {
    const directories = new Set(payload.map(file => path.dirname(file.relative)));
    directories.delete('.');
    await forBundleFiles([...directories], signal, async dir => {
      await fs.promises.mkdir(path.join(stage, dir), { recursive: true });
    });
    await forBundleFiles(payload, signal, entry =>
      fs.promises.writeFile(path.join(stage, entry.relative), entry.data, { flag: 'wx', signal }));
    if (profileExists()) return;
    try {
      fs.renameSync(stage, home);
    } catch (error) {
      if (profileExists()) return;
      throw error;
    }
    published = true;
    markVerified();
  } finally {
    if (!published) await fs.promises.rm(stage, { recursive: true, force: true });
  }
}

/** Install missing bundled files without replacing any user-owned content. */
export function provisionBundledSkills(sourceDir: string, home: string, provenance: string, name: string): void {
  const { payload, markVerified } = prepareBundle(sourceDir, home, provenance, name);
  for (const entry of payload) {
    const target = path.join(home, entry.relative);
    if (fs.existsSync(target)) {
      if (entry.previousSha256 && isOldBundleFile(target, home, entry.previousSha256)) {
        const stage = target + '.' + randomUUID() + '.tmp';
        try {
          fs.writeFileSync(stage, entry.data, { flag: 'wx' });
          if (isOldBundleFile(target, home, entry.previousSha256)) fs.renameSync(stage, target);
        } finally { fs.rmSync(stage, { force: true }); }
      }
      continue;
    }
    fs.mkdirSync(path.dirname(target), { recursive: true });
    try {
      fs.writeFileSync(target, entry.data, { flag: 'wx' });
    } catch (error) {
      // Another profile request may have installed the same missing file.
      if ((error as NodeJS.ErrnoException).code !== 'EEXIST') throw error;
    }
  }
  markVerified();
}

function isOldBundleFile(target: string, home: string, previous: string | string[]) {
  if (!fs.lstatSync(target, { throwIfNoEntry: false })?.isFile()) return false;
  const relative = path.relative(fs.realpathSync(home), fs.realpathSync(target));
  if (relative.startsWith('..' + path.sep) || path.isAbsolute(relative)) return false;
  const bytes = fs.readFileSync(target);
  return [previous].flat().some(hash => !!verifiedBundledSkillData(bytes, hash));
}

function readManifest(bytes: Buffer, name: string): BundleFile[] {
  const manifest = JSON.parse(bytes.toString('utf8')) as { files?: BundleFile[] };
  if (!Array.isArray(manifest.files)) throw new Error(`${name}技能资源清单无效`);
  const paths = new Set<string>();
  return manifest.files.filter(entry => !entry.path.split('/').some(part => part === '.gitignore' || part === '.DS_Store')).map(entry => {
    if (!/^skills\/[a-z0-9-]+\//.test(entry.path)
      || entry.path.split('/').some(part => !part || part === '.' || part === '..' || part.includes('\\') || part.includes(':'))
      || paths.has(entry.path) || !/^[a-f0-9]{64}$/i.test(entry.sha256)
      || entry.previousSha256 !== undefined && ![entry.previousSha256].flat().every(hash => typeof hash === 'string' && /^[a-f0-9]{64}$/i.test(hash))) {
      throw new Error(`${name}技能资源路径无效`);
    }
    paths.add(entry.path);
    return entry;
  });
}
