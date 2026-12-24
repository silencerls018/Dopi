import crypto from 'node:crypto'
import fs from 'node:fs'
import path from 'node:path'
import { renameSyncWithRetry } from '../../jsonFile'
import { getSettingsRoot } from '../../settings/settingsRoot'
import { isBoundWritingSkillId } from '../../shared/boundWritingSkillId'
import { describeNativeSkill, NATIVE_SKILL_LIMITS, readSkillDirectory, writeSkillDirectory, type NativeSkillPackage } from './skillPackage'

export { isBoundWritingSkillId }

function cacheRoot() {
  const parent = path.resolve(getSettingsRoot())
  fs.mkdirSync(parent, { recursive: true })
  const cache = path.join(parent, 'writing-skill-snapshots')
  fs.mkdirSync(cache, { recursive: true, mode: 0o700 })
  const stat = fs.lstatSync(cache)
  if (!stat.isDirectory() || stat.isSymbolicLink()) throw new Error('写词 Skill 快照目录无效')
  return cache
}

function contentId(pkg: NativeSkillPackage) {
  const hash = crypto.createHash('sha256').update(JSON.stringify(pkg.name))
  for (const file of [...pkg.files].sort((a, b) => Buffer.from(a.relativePath).compare(Buffer.from(b.relativePath)))) {
    hash.update(JSON.stringify([file.relativePath, !!file.executable, file.bytes.length])).update(file.bytes)
  }
  const fingerprint = hash.digest('hex')
  return { id: 'writing-bound:' + fingerprint, name: pkg.name, description: pkg.description, fingerprint }
}

function verifiedSnapshot(id: string) {
  if (!isBoundWritingSkillId(id)) throw new Error('无效的写词 Skill 快照标识')
  const entry = path.join(cacheRoot(), id.slice('writing-bound:'.length))
  const stat = fs.lstatSync(entry, { throwIfNoEntry: false })
  if (!stat?.isDirectory() || stat.isSymbolicLink()) throw new Error('本次使用的写词 Skill 快照已不可用，请重新选择')
  const infoPath = path.join(entry, 'metadata.json'), infoStat = fs.lstatSync(infoPath)
  if (!infoStat.isFile() || infoStat.isSymbolicLink() || infoStat.size > NATIVE_SKILL_LIMITS.files * (NATIVE_SKILL_LIMITS.pathLength * 4 + 16) + 2048) throw new Error('写词 Skill 快照元数据无效')
  const info = JSON.parse(fs.readFileSync(infoPath, 'utf8'))
  if (typeof info?.name !== 'string' || !Array.isArray(info.executable) || info.executable.length > NATIVE_SKILL_LIMITS.files) throw new Error('写词 Skill 快照元数据无效')
  const folder = path.join(entry, 'package'), files = readSkillDirectory(folder)
  // Archives can declare executable scripts even on NTFS, where lstat cannot report the mode.
  const executable = new Set(info.executable)
  const pkg = describeNativeSkill(files.map(file => ({ ...file, executable: executable.has(file.relativePath) })), info.name)
  const binding = contentId(pkg)
  if (binding.id !== id) throw new Error('本次写词 Skill 快照内容已变化，请重新选择')
  return { binding, pkg, path: path.join(folder, 'SKILL.md') }
}

export function readBoundWritingSkillPackage(id: string) {
  return verifiedSnapshot(id).pkg
}

export function resolveBoundWritingSkill(id: string) {
  const snapshot = verifiedSnapshot(id)
  return { id, name: snapshot.pkg.name, path: snapshot.path, resourceNames: snapshot.pkg.files.map(file => file.relativePath) }
}

export function describeBoundWritingSkill(id: string) {
  return verifiedSnapshot(id).binding
}

/** Publish one immutable, non-discoverable snapshot. A later edit or deletion of
 * the original library cannot switch the package under an already-bound request. */
export function snapshotWritingSkill(pkg: NativeSkillPackage) {
  const binding = contentId(pkg), root = cacheRoot(), target = path.join(root, binding.fingerprint)
  if (fs.existsSync(target)) return describeBoundWritingSkill(binding.id)
  const stage = fs.mkdtempSync(path.join(root, '.pending-'))
  try {
    const folder = path.join(stage, 'package')
    fs.mkdirSync(folder)
    writeSkillDirectory(folder, pkg.files)
    fs.writeFileSync(path.join(stage, 'metadata.json'), JSON.stringify({
      name: pkg.name, executable: pkg.files.filter(file => file.executable).map(file => file.relativePath),
    }), { flag: 'wx', mode: 0o600 })
    try { renameSyncWithRetry(stage, target) }
    catch (error) {
      if (!fs.existsSync(target)) throw error
      return describeBoundWritingSkill(binding.id)
    }
    return binding
  } finally { fs.rmSync(stage, { recursive: true, force: true }) }
}
