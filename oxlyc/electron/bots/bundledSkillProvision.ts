import fs from 'node:fs';
import path from 'node:path';
import { randomUUID } from 'node:crypto';
import { verifiedBundledSkillData } from './bundledSkillIntegrity';

type BundleFile = { path: string; sha256: string; previousSha256?: string | string[] };
type VerifiedManifest = { bytes: Buffer; files: BundleFile[] };

// Cache only the small manifest, never the image payloads. An application
// restart or a changed manifest requires a complete verification again.
const verifiedManifests = new Map<string, VerifiedManifest>();

/** Install missing bundled files without replacing any user-owned content. */
export function provisionBundledSkills(sourceDir: string, home: string, provenance: string, name: string): void {
  const source = path.resolve(sourceDir);
  const manifestBytes = fs.readFileSync(path.join(source, 'SOURCE.json'));
  const previous = verifiedManifests.get(source);
  const cached = previous?.bytes.equals(manifestBytes) ? previous : undefined;
  const files = cached?.files ?? readManifest(manifestBytes, name);
  // On a new bundle version, verify everything before writing anything. On
  // subsequent calls, still repair missing files, validating each repair.
  const payload: {relative: string; data: Buffer; previousSha256?: BundleFile['previousSha256']}[] = files.filter(entry =>
    !cached || !fs.existsSync(path.join(home, entry.path)) || entry.previousSha256 && isOldBundleFile(path.join(home, entry.path), home, entry.previousSha256)
  ).map(entry => {
    const data = verifiedBundledSkillData(fs.readFileSync(path.join(source, entry.path)), entry.sha256);
    if (!data) throw new Error(`${name}技能资源校验失败：${entry.path}`);
    return { relative: entry.path, data, previousSha256: entry.previousSha256 };
  });
  const manifestTarget = `${provenance}-source.json`;
  if (!fs.existsSync(path.join(home, manifestTarget))) payload.push({ relative: manifestTarget, data: manifestBytes });
  const licenseTarget = `${provenance}-LICENSE`;
  if (!cached || !fs.existsSync(path.join(home, licenseTarget))) {
    payload.push({ relative: licenseTarget, data: fs.readFileSync(path.join(source, 'LICENSE')) });
  }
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
  verifiedManifests.set(source, { bytes: manifestBytes, files });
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
