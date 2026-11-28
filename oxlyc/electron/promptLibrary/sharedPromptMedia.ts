import fs from 'node:fs'
import path from 'node:path'
import { promptCoverRoot } from './promptCoverStorage'
import type { SharedPromptBundle, SharedPromptMedia } from './sharedPromptBundle'
import { verifyPromptMedia } from './promptMediaIo'

const FILE_PATTERN = /^media\/([a-f0-9]{64})\.(png|jpg|jpeg|webp|gif|avif|mp4|webm|mov|m4v)$/

export function assertSharedMedia(value: unknown): asserts value is SharedPromptMedia {
  if (!value || typeof value !== 'object') throw new Error('共享提示词媒体格式无效。')
  const media = value as SharedPromptMedia
  const match = typeof media.file === 'string' ? FILE_PATTERN.exec(media.file) : null
  const type = match && /^(mp4|webm|mov|m4v)$/.test(match[2]) ? 'video' : 'image'
  if (!match || media.sha256 !== match[1] || media.type !== type || !Number.isSafeInteger(media.bytes)
    || media.bytes <= 0 || media.bytes > 512 * 1024 * 1024) throw new Error('共享提示词媒体路径、类型或校验信息无效。')
}

export function sharedMediaUrl(media: SharedPromptMedia): string {
  return `oxlyc-local://prompt-cover/${path.posix.basename(media.file)}`
}

export function sharedMediaFiles(bundle: SharedPromptBundle): SharedPromptMedia[] {
  const media = bundle.prompts.flatMap((item) => [
    ...(item.cover ? [item.cover] : []), ...(item.referenceImages ?? []).map((reference) => reference.media),
  ])
  const unique = new Map<string, SharedPromptMedia>()
  for (const item of media) {
    assertSharedMedia(item)
    const previous = unique.get(item.file)
    if (previous && (previous.sha256 !== item.sha256 || previous.bytes !== item.bytes || previous.type !== item.type)) throw new Error('共享媒体校验信息冲突。')
    unique.set(item.file, item)
  }
  return [...unique.values()]
}

/** Verify every bundled file before copying any. Newly created files are
 * removed if JSON persistence fails; existing local files are never replaced. */
export async function installSharedMedia(bundle: SharedPromptBundle, bundleFile: string, requiredUrls: ReadonlySet<string>,
  onProgress?: (completed: number, total: number) => void): Promise<{ rollback: () => Promise<void> }> {
  const assets = sharedMediaFiles(bundle).filter(media => requiredUrls.has(sharedMediaUrl(media)))
  const sourceRoot = await fs.promises.realpath(path.dirname(bundleFile))
  const covers = promptCoverRoot()
  const created: string[] = []
  const sources: { media: SharedPromptMedia; source: string; target: string }[] = []
  let completed = 0
  onProgress?.(0, assets.length * 2)
  for (const media of assets) {
    const source = await fs.promises.realpath(path.join(sourceRoot, media.file))
    const relative = path.relative(sourceRoot, source)
    if (relative.startsWith('..') || path.isAbsolute(relative)) throw new Error('共享提示词媒体路径越界。')
    await verifyPromptMedia(source, media)
    sources.push({ media, source, target: path.join(covers, path.posix.basename(media.file)) })
    onProgress?.(++completed, assets.length * 2)
  }
  const rollback = async () => { for (const file of created) { try { await fs.promises.unlink(file) } catch { /* An unused media file is safe to retain. */ } } }
  try {
    if (sources.length) await fs.promises.mkdir(covers, { recursive: true })
    for (const { media, source, target } of sources) {
      try {
        await fs.promises.copyFile(source, target, fs.constants.COPYFILE_EXCL)
        created.push(target)
      } catch (error) {
        if ((error as NodeJS.ErrnoException).code !== 'EEXIST') throw error
      }
      await verifyPromptMedia(target, media)
      onProgress?.(++completed, assets.length * 2)
    }
    return { rollback }
  } catch (error) { await rollback(); throw error }
}
