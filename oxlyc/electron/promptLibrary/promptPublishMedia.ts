import { resolveMediaPath } from '../assets/managedMedia'
import fs from 'node:fs'
import path from 'node:path'
import type { PromptMediaType } from './promptLibraryTypes'
import type { SharedPrompt, SharedPromptMedia } from './sharedPromptBundle'
import type { PublishEdit } from './promptSyncPlan'
import { hashPromptMedia, verifyPromptMedia } from './promptMediaIo'

const extensions = new Map<string, PromptMediaType>([
  ['png', 'image'], ['jpg', 'image'], ['jpeg', 'image'], ['webp', 'image'], ['gif', 'image'], ['avif', 'image'],
  ['mp4', 'video'], ['webm', 'video'], ['mov', 'video'], ['m4v', 'video'],
])

function inside(root: string, relative: string): string {
  const file = path.resolve(root, relative)
  const relation = path.relative(path.resolve(root), file)
  if (!relation || relation.startsWith('..') || path.isAbsolute(relation)) throw new Error('媒体路径超出本地存储目录。')
  const actual = fs.realpathSync(file)
  const realRelation = path.relative(fs.realpathSync(root), actual)
  if (realRelation.startsWith('..') || path.isAbsolute(realRelation)) throw new Error('媒体链接超出本地存储目录。')
  return actual
}

export function resolveLocalPromptMedia(urlValue: string, settingsRoot: string): string {
  const url = new URL(urlValue)
  if (url.protocol !== 'oxlyc-local:' || url.search || url.hash) throw new Error('只能发布本地封面和视频；请先将外部媒体保存到本地。')
  if (url.hostname === 'prompt-cover') return inside(path.join(settingsRoot, 'prompt-library-covers'), decodeURIComponent(url.pathname.slice(1)))
  if (url.hostname === 'asset') {
    const [id, ...parts] = url.pathname.slice(1).split('/').map(decodeURIComponent)
    if (!id || parts.some(part => !part || part === '..' || /[\\/]/.test(part))) throw new Error('项目媒体路径无效。')
    const registry = JSON.parse(fs.readFileSync(path.join(settingsRoot, 'recent-workspaces.json'), 'utf8')) as Array<{ id: string; rootPath: string }>
    const project = registry.find(item => item.id === id)
    if (!project?.rootPath) throw new Error('封面所属项目已移动，无法发布这条提示词。')
    return inside(project.rootPath, resolveMediaPath(project.rootPath, parts.join('/')))
  }
  throw new Error('无法发布此类本地媒体地址。')
}

async function publishMedia(url: string, expected: PromptMediaType, settingsRoot: string, bundleRoot: string): Promise<SharedPromptMedia> {
  const source = resolveLocalPromptMedia(url, settingsRoot)
  const extension = path.extname(source).slice(1).toLowerCase()
  const type = extensions.get(extension)
  if (!type || type !== expected) throw new Error('封面或参考图类型与提示词不符。')
  const { sha256, bytes } = await hashPromptMedia(source)
  const file = `media/${sha256}.${extension}`
  const target = path.join(bundleRoot, file)
  await fs.promises.mkdir(path.dirname(target), { recursive: true })
  try { await fs.promises.copyFile(source, target, fs.constants.COPYFILE_EXCL) }
  catch (error) { if ((error as NodeJS.ErrnoException).code !== 'EEXIST') throw error }
  await verifyPromptMedia(target, { bytes, sha256 })
  return { file, sha256, bytes, type }
}

export type PublishedMediaCache = Map<string, Promise<SharedPromptMedia>>

export async function publishPromptEdit(edit: PublishEdit, settingsRoot: string, bundleRoot: string,
  mediaCache: PublishedMediaCache = new Map()): Promise<SharedPrompt> {
  const { row, id, base } = edit
  const publish = (url: string, type: PromptMediaType) => {
    const key = `${type}\0${url}`
    if (!mediaCache.has(key)) mediaCache.set(key, publishMedia(url, type, settingsRoot, bundleRoot))
    return mediaCache.get(key)!
  }
  try {
    let cover = base?.cover ?? null
    if (edit.cover || !base) {
      if (row.mediaUrl && row.promptType === 'image' && row.mediaType !== 'image') throw new Error('图片提示词不能使用视频封面。')
      cover = row.mediaUrl ? await publish(row.mediaUrl, row.mediaType) : null
    }
    const referenceImages: NonNullable<SharedPrompt['referenceImages']> = []
    if (edit.references || !base) {
      for (const ref of row.referenceImages ?? []) referenceImages.push({
        media: await publish(ref.url, 'image'), ...(ref.title ? { title: ref.title } : {}),
      })
    } else referenceImages.push(...base.referenceImages ?? [])
    return {
      id,
      title: edit.text || !base ? row.title : base.title,
      prompt: edit.text || !base ? row.prompt : base.prompt,
      promptType: edit.text || !base ? row.promptType : base.promptType,
      tags: edit.text || !base ? row.tags ?? [] : base.tags,
      cover, referenceImages,
    }
  } catch (error) {
    throw new Error(`无法发布“${row.title}”：${error instanceof Error ? error.message : String(error)}`, { cause: error })
  }
}
