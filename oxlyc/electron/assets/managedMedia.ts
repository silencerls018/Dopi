import { invalidFilenameCharacters } from '../shared/textCharacters'
import fs from 'node:fs'
import path from 'node:path'
import { createHash, randomUUID } from 'node:crypto'
import { writeJsonFileAtomic } from '../jsonFile'
import { resolveWorkspaceRelativePath } from '../workspace/workspacePaths'

const prefix = '.oxlyc/media/'
const tags = { character: '角色', scene: '场景', prop: '道具' } as const
export type MediaTag = keyof typeof tags
export type MediaMeta = Record<string, unknown>

export function fileStem(value: string, fallback = '未命名'): string {
  const name = value.trim().replace(invalidFilenameCharacters, '_').slice(0, 90).replace(/[. ]+$/g, '') || fallback
  return /^(?:con|prn|aux|nul|com[1-9]|lpt[1-9])(?:\.|$)/i.test(name) ? '_' + name : name
}

const outputTypes: Record<string, string> = { image: '图片', video: '视频', audio: '音频', text: '文本', model: '模型' }
const reservedOutputFolders = new Set([...Object.values(outputTypes), '文件'])

export function sceneMediaFolderName(value: string): string {
  const name = fileStem(value)
  return reservedOutputFolders.has(name) ? name + '-场次' : name
}

export function mediaFolder(generated: boolean, scene: string, mime: string, tag?: unknown): string {
  if (tag === 'character' || tag === 'scene' || tag === 'prop') return '素材/' + tags[tag]
  if (!generated) return '素材/未分类'
  const kind = mime.split('/')[0]
  const type = outputTypes[kind] || '文件'
  return ['成果', scene && sceneMediaFolderName(scene), type].filter(Boolean).join('/')
}

function sameDirectoryEntry(first: string, second?: string): boolean {
  if (first === second) return true
  if (!second || first.toLowerCase() !== second.toLowerCase() || !fs.existsSync(first)) return false
  return fs.realpathSync.native(first) === fs.realpathSync.native(second)
}

/** Exclusively create the destination before releasing the old name. */
export function linkOrCopyMedia(source: string, destination: string) {
  try { fs.linkSync(source, destination) }
  catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'EEXIST') throw error
    fs.copyFileSync(source, destination, fs.constants.COPYFILE_EXCL)
  }
}

// Reserve both names before using the OS rename. A plain title change on an
// exFAT/network volume must not fall back to copying a multi-GB media file.
function renameInPlace(source: string, destination: string, meta: MediaMeta) {
  const sidecar = destination + '.meta'
  fs.writeFileSync(sidecar, JSON.stringify(meta), { flag: 'wx' })
  try {
    fs.closeSync(fs.openSync(destination, 'wx'))
    try { fs.renameSync(source, destination) }
    catch (error) {
      fs.rmSync(destination, { force: true })
      throw error
    }
  } catch (error) {
    fs.rmSync(sidecar, { force: true })
    throw error
  }
  fs.rmSync(source + '.meta', { force: true })
}

export function availableMediaPath(root: string, folder: string, stem: string, ext: string, current?: string): string {
  const directory = resolveWorkspaceRelativePath(root, folder)
  fs.mkdirSync(directory, { recursive: true })
  for (let n = 0; ; n++) {
    const name = fileStem(stem) + (n ? '(' + n + ')' : '') + ext
    const target = resolveWorkspaceRelativePath(root, folder + '/' + name)
    if (sameDirectoryEntry(target, current) || (!fs.existsSync(target) && !fs.existsSync(target + '.meta') && !hasMediaPointer(root, mediaRelativePath(root, target)))) return target
  }
}

export function createMediaKey(file: string): string {
  return prefix + randomUUID() + path.extname(file)
}

export function hasMediaPointer(root: string, key: string): boolean {
  return fs.existsSync(pointerPath(root, key))
}

export function usesMediaLayout(root: string): boolean {
  return fs.existsSync(path.join(root, '.oxlyc', 'media-layout.json'))
}

export function mediaIndexPath(key: string): string {
  const hash = createHash('sha256').update(key).digest('hex')
  return '.oxlyc/media-index/' + hash + '.json'
}

function pointerPath(root: string, key: string): string {
  return resolveWorkspaceRelativePath(root, mediaIndexPath(key))
}

function readMeta(file: string): MediaMeta {
  try { return JSON.parse(fs.readFileSync(file + '.meta', 'utf8')) } catch { return {} }
}

export function mediaRelativePath(root: string, file: string): string {
  return path.relative(root, file).split(path.sep).join('/')
}

export function indexMedia(root: string, key: string, file: string, previous?: string): void {
  writeJsonFileAtomic(pointerPath(root, key), { key, paths: [file, ...(previous ? [previous] : [])].map(p => mediaRelativePath(root, p)) })
}

/** The sidecar check keeps stale URLs from opening a different file that reused the same name. */
export function resolveMediaPath(root: string, key: string): string {
  const direct = resolveWorkspaceRelativePath(root, key)
  const pointer = pointerPath(root, key)
  if (!fs.existsSync(pointer)) return direct
  const record = JSON.parse(fs.readFileSync(pointer, 'utf8'))
  if (record.key !== key || !Array.isArray(record.paths)) return direct
  for (const relative of record.paths) {
    const file = resolveWorkspaceRelativePath(root, relative)
    if (fs.existsSync(file) && readMeta(file).mediaKey === key) return file
  }
  throw new Error('项目素材文件已丢失')
}

export function organizeMedia(root: string, relative: string, title: string | undefined, tag: MediaTag | null | undefined, outputFolder?: string) {
  const source = resolveMediaPath(root, relative)
  const meta = readMeta(source)
  // Only media written by this application can be moved. Workspace references may be user originals.
  if (!fs.existsSync(source)) {
    if (relative.startsWith(prefix)) throw new Error('项目素材文件已丢失')
    return null
  }
  const physical = mediaRelativePath(root, source)
  const legacy = /^assets\/(imported|generated)\//.test(physical) ||
    (physical.split('/').length >= 3 && fs.existsSync(resolveWorkspaceRelativePath(root, physical.split('/')[0] + '/.oxlyc-scene.json')))
  const managed = (physical.startsWith('素材/') || physical.startsWith('成果/')) && typeof meta.mediaKey === 'string'
  if (!meta.kind || (!legacy && !managed) || !fs.statSync(source).isFile()) return null
  const ext = path.extname(source)
  const originalName = path.basename(source, ext)
  const key = typeof meta.mediaKey === 'string' ? meta.mediaKey : relative
  const visualTag = tag === undefined ? meta.visualTag : tag
  const existingFolder = path.dirname(mediaRelativePath(root, source)).replace(/\\/g, '/')
  const homeFolder = outputFolder || (existingFolder.startsWith('成果/') ? existingFolder : typeof meta.homeFolder === 'string' ? meta.homeFolder : existingFolder)
  const folder = tag === undefined ? outputFolder || existingFolder : tag ? mediaFolder(false, '', '', visualTag)
    : homeFolder.startsWith('成果/') ? homeFolder : '素材/未分类'
  let stem = title?.trim() || originalName
  if (ext && stem.toLowerCase().endsWith(ext.toLowerCase())) stem = stem.slice(0, -ext.length) || originalName
  const destination = availableMediaPath(root, folder, stem, ext, source)
  const name = path.basename(destination, ext)
  const nextMeta = { ...meta, mediaKey: key, homeFolder, visualTag }
  if (destination === source && meta.mediaKey === key && meta.visualTag === visualTag) {
    return { title: originalName, key, relativePath: mediaRelativePath(root, source) }
  }
  if (destination !== source) {
    // Publish both possible locations before the atomic file move, so even an interrupted move resolves.
    writeJsonFileAtomic(source + '.meta', { ...meta, mediaKey: key })
    const caseOnly = sameDirectoryEntry(destination, source)
    const inPlace = !caseOnly && path.dirname(destination) === path.dirname(source)
    // Prefer the complete original until the OS atomically replaces our reserved destination.
    if (inPlace) indexMedia(root, key, source, destination)
    else indexMedia(root, key, destination, source)
    if (inPlace) {
      renameInPlace(source, destination, nextMeta)
    } else if (caseOnly) {
      fs.renameSync(source, destination)
      fs.renameSync(source + '.meta', destination + '.meta')
      writeJsonFileAtomic(destination + '.meta', nextMeta)
    } else {
      linkOrCopyMedia(source, destination)
      let createdSidecar = false
      try {
        fs.writeFileSync(destination + '.meta', JSON.stringify(nextMeta), { flag: 'wx' })
        createdSidecar = true
        fs.unlinkSync(source)
      } catch (error) {
        if (createdSidecar) fs.rmSync(destination + '.meta', { force: true })
        fs.rmSync(destination, { force: true })
        throw error
      }
      fs.rmSync(source + '.meta', { force: true })
    }
  } else {
    writeJsonFileAtomic(source + '.meta', nextMeta)
    indexMedia(root, key, source)
  }
  return { title: name, key, relativePath: mediaRelativePath(root, destination) }
}
