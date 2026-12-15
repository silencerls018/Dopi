import { app } from 'electron'
import crypto from 'node:crypto'
import fs from 'node:fs'
import path from 'node:path'
import type { LibraryPrompt, PromptMediaType } from './promptLibraryTypes'
import { assertSharedMedia, sharedMediaUrl } from './sharedPromptMedia'

export type SharedPromptMedia = { file: string; sha256: string; bytes: number; type: PromptMediaType }
export type SharedPrompt = {
  id: string; title: string; prompt: string; promptType: PromptMediaType; tags: string[];
  cover?: SharedPromptMedia | null;
  referenceImages?: { media: SharedPromptMedia; title?: string }[];
}
export type SharedPromptBundle = { schema: 'oxlyc-prompt-bundle/v1' | 'oxlyc-prompt-bundle/v2'; prompts: SharedPrompt[] }
export type PromptSyncCounts = { added: number; updated: number; preserved: number; unchanged: number; version: string }

export function promptFingerprint(item: Pick<SharedPrompt, 'title' | 'prompt' | 'promptType'> & { tags?: string[] }): string {
  return crypto.createHash('sha256').update(JSON.stringify([item.title, item.prompt, item.promptType, item.tags ?? []])).digest('hex')
}

export function sharedPromptBundlePath(appRoot = app.getAppPath()): string {
  if (!app.isPackaged) {
    const localBundle = path.join(appRoot, '.runtime', 'prompt-library', 'prompts.json')
    if (fs.existsSync(localBundle)) return localBundle
  }
  return path.join(appRoot, 'resources', 'prompt-library', 'prompts.json')
}

export function readSharedPromptBundle(file = sharedPromptBundlePath()): SharedPromptBundle {
  const bundle: unknown = JSON.parse(fs.readFileSync(file, 'utf8'))
  if (!bundle || typeof bundle !== 'object' || !['oxlyc-prompt-bundle/v1', 'oxlyc-prompt-bundle/v2'].includes((bundle as SharedPromptBundle).schema) || !Array.isArray((bundle as SharedPromptBundle).prompts)) {
    throw new Error('共享提示词包格式无效。')
  }
  const ids = new Set<string>()
  const prompts = (bundle as SharedPromptBundle).prompts
  for (const item of prompts) {
    if (!item || typeof item !== 'object' || typeof item.id !== 'string' || !/^shared-[a-f0-9]{24}$/.test(item.id)
      || ids.has(item.id) || typeof item.title !== 'string' || !item.title.trim()
      || typeof item.prompt !== 'string' || !item.prompt.trim()
      || !['image', 'video'].includes(item.promptType) || !Array.isArray(item.tags) || item.tags.some(tag => typeof tag !== 'string')) {
      throw new Error('共享提示词包包含无效或重复条目。')
    }
    ids.add(item.id)
    if ((bundle as SharedPromptBundle).schema === 'oxlyc-prompt-bundle/v2') {
      if (item.cover !== null) {
        assertSharedMedia(item.cover)
        if (item.promptType === 'image' && item.cover.type !== 'image') throw new Error('图片提示词不能使用视频封面。')
      }
      if (!Array.isArray(item.referenceImages)) throw new Error('共享提示词参考图格式无效。')
      for (const reference of item.referenceImages) {
        if (!reference || typeof reference !== 'object' || (reference.title !== undefined && typeof reference.title !== 'string')) throw new Error('共享提示词参考图格式无效。')
        assertSharedMedia(reference.media)
        if (reference.media.type !== 'image') throw new Error('共享参考图必须是图片。')
      }
    } else if (item.cover !== undefined || item.referenceImages !== undefined) throw new Error('旧版共享包不能包含媒体。')
  }
  return { schema: (bundle as SharedPromptBundle).schema, prompts }
}

function mediaFingerprint(value: unknown): string {
  return crypto.createHash('sha256').update(JSON.stringify(value)).digest('hex')
}

export function coverFingerprint(item: Pick<LibraryPrompt, 'mediaUrl' | 'mediaType'>): string {
  return mediaFingerprint(item.mediaUrl ? [item.mediaUrl, item.mediaType] : null)
}

export function referencesFingerprint(item: Pick<LibraryPrompt, 'referenceImages'>): string {
  return mediaFingerprint((item.referenceImages ?? []).map(ref => [ref.url, ref.title ?? '', ref.sourceUrl ?? '']))
}

export function incomingMedia(shared: SharedPrompt, promptType: PromptMediaType) {
  return {
    mediaUrl: shared.cover ? sharedMediaUrl(shared.cover) : '',
    mediaType: shared.cover?.type ?? promptType,
    referenceImages: (shared.referenceImages ?? []).map(ref => ({
      url: sharedMediaUrl(ref.media), ...(ref.title ? { title: ref.title } : {}),
    })),
  }
}

/** A private duplicate is skipped, never adopted. Only records created by sync
 * have shared-prompts ownership; older accidentally adopted rows are detached.
 * Text, cover and references have independent local-edit protection. */
export function mergeSharedPrompts(local: LibraryPrompt[], bundle: SharedPromptBundle, now = new Date().toISOString()): { prompts: LibraryPrompt[]; counts: PromptSyncCounts; changed: boolean } {
  let changed = false
  const prompts = local.map(item => {
    if (item.sharedPrompt && item.sourceId !== 'shared-prompts') {
      const copy = { ...item }
      delete copy.sharedPrompt
      changed = true
      return copy
    }
    return { ...item }
  })
  const counts = { added: 0, updated: 0, preserved: 0, unchanged: 0,
    version: crypto.createHash('sha256').update(JSON.stringify(bundle)).digest('hex').slice(0, 12) }
  const includesMedia = bundle.schema === 'oxlyc-prompt-bundle/v2'
  for (const shared of bundle.prompts) {
    const fingerprint = promptFingerprint(shared)
    const index = prompts.findIndex(item => item.sourceId === 'shared-prompts' && item.sharedPrompt?.id === shared.id)
    if (index < 0) {
      if (prompts.some(item => item.sourceId !== 'shared-prompts' && item.title === shared.title && item.prompt === shared.prompt && item.promptType === shared.promptType)) {
        counts.unchanged++
        continue
      }
      const media = incomingMedia(shared, shared.promptType)
      prompts.push({ id: 'user-' + crypto.randomUUID(), title: shared.title, prompt: shared.prompt,
        promptType: shared.promptType, tags: [...shared.tags], ...media,
        origin: 'user', source: '共享提示词', sourceId: 'shared-prompts', sourceUrl: '', updatedAt: now,
        sharedPrompt: { id: shared.id, fingerprint, ...(includesMedia ? {
          coverFingerprint: coverFingerprint(media), referencesFingerprint: referencesFingerprint(media),
        } : {}) } })
      counts.added++
      changed = true
      continue
    }
    const current = prompts[index]
    const metadata = { ...current.sharedPrompt! }
    const next = { ...current, sharedPrompt: metadata }
    let updated = false
    let preserved = false
    const textHash = promptFingerprint(current)
    const coverHash = coverFingerprint(current)
    const referencesHash = referencesFingerprint(current)
    const coverEdited = metadata.localCoverEdited || (metadata.coverFingerprint
      ? coverHash !== metadata.coverFingerprint : Boolean(current.mediaUrl))
    const referencesEdited = metadata.localReferencesEdited || (metadata.referencesFingerprint
      ? referencesHash !== metadata.referencesFingerprint : Boolean(current.referenceImages?.length))
    // Preserve a locally chosen video cover together with its video prompt type.
    const incompatibleLocalCover = coverEdited && Boolean(current.mediaUrl) && current.mediaType === 'video' && shared.promptType === 'image'
    if (textHash === fingerprint) metadata.fingerprint = fingerprint
    else if (textHash !== metadata.fingerprint || incompatibleLocalCover) preserved = true
    else {
      Object.assign(next, { title: shared.title, prompt: shared.prompt, promptType: shared.promptType, tags: [...shared.tags] })
      metadata.fingerprint = fingerprint
      updated = true
    }
    if (includesMedia) {
      const incoming = incomingMedia(shared, next.promptType)
      const nextCoverHash = coverFingerprint(incoming)
      const nextReferencesHash = referencesFingerprint(incoming)
      if (coverEdited) {
        metadata.localCoverEdited = true
        if (coverHash !== nextCoverHash) preserved = true
      } else if (next.promptType === 'image' && incoming.mediaUrl && incoming.mediaType === 'video') {
        preserved = true
      } else {
        next.mediaUrl = incoming.mediaUrl
        next.mediaType = incoming.mediaType
        metadata.coverFingerprint = nextCoverHash
        if (coverHash !== nextCoverHash) updated = true
      }
      if (referencesEdited) {
        metadata.localReferencesEdited = true
        if (referencesHash !== nextReferencesHash) preserved = true
      } else {
        next.referenceImages = incoming.referenceImages
        metadata.referencesFingerprint = nextReferencesHash
        if (referencesHash !== nextReferencesHash) updated = true
      }
    }
    if (updated) { next.updatedAt = now; counts.updated++ }
    if (preserved) counts.preserved++
    if (!updated && !preserved) counts.unchanged++
    if (JSON.stringify(next) !== JSON.stringify(current)) { prompts[index] = next; changed = true }
  }
  return { prompts, counts, changed }
}
