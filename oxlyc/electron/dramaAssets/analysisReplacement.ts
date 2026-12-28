import { randomUUID } from 'node:crypto'
import fs from 'node:fs'
import path from 'node:path'
import { writeJsonFileAtomic } from '../jsonFile'
import { resolveWorkspaceRelativePath } from '../workspace/workspacePaths'
import type { DramaAsset, DramaLibrary } from '../shared/drama/model'
import type { AnalysisPublicationReceipt } from '../shared/drama/publicationMode'
import { linkKnownCanvases, type SceneCanvasEntry } from '../shared/drama/sceneCanvasLinks'
import { buildDramaBackup } from './libraryBackup'
import type { DramaDocumentSnapshot, DramaImageRef } from './libraryStore'
import type { AnalysisTask } from './analysisStore'

type SourceImage = { sourceId: string | null; sourceName: string; mediaKey: string; pinned?: true }
type StoredImages = {
  status: string
  selected?: DramaImageRef
  provisional?: DramaImageRef
  finalDemoted?: true
  history: DramaImageRef[]
  turnaroundSources?: Record<string, string>
  sourcesByImage?: Record<string, SourceImage[]>
  editedPrompts?: Record<string, unknown>
  writingByImage?: Record<string, unknown>
}

type Stats = Pick<AnalysisPublicationReceipt, 'preservedCards' | 'preservedImages' | 'unmatchedCards' | 'backupName'>
type Replacement = {
  taskId: string; revision: number; mode: 'replace' | 'replace-keep-images'; libraryRevision: number; stats: Stats
}

const normalize = (s: string) => s.normalize('NFKC').trim().replace(/\s+/gu, ' ').toLowerCase()
const cardKey = (asset: DramaAsset) => JSON.stringify([asset.category, normalize(asset.canonicalName)])
const active = (asset: DramaAsset) => !asset.archived && !asset.userDeleted

function identityIndex(library: DramaLibrary) {
  const cards = new Map<string, DramaAsset | null>()
  const roles = new Map<string, Set<string>>()
  for (const asset of library.assets) {
    if (!active(asset)) continue
    const key = cardKey(asset)
    cards.set(key, asset.identityReview || cards.has(key) ? null : asset)
    if (asset.category !== 'character') continue
    const subject = normalize(asset.subject)
    const ids = roles.get(subject) ?? new Set<string>()
    ids.add(asset.subjectId)
    roles.set(subject, ids)
  }
  return { cards, roles }
}

/** Only migrate unique canonical matches. A cast code, a short name, or a shared
 * English alias alone is insufficient evidence for transferring a portrait. */
function alignCards(before: DramaLibrary, after: DramaLibrary) {
  const previous = identityIndex(before)
  const current = identityIndex(after)
  const ids = new Map<string, string>()
  for (const [key, asset] of previous.cards) {
    const next = current.cards.get(key)
    if (!asset || !next || normalize(asset.variant) !== normalize(next.variant)) continue
    if (asset.ageStage && next.ageStage && normalize(asset.ageStage) !== normalize(next.ageStage)) continue
    const subject = normalize(asset.subject)
    if (subject !== normalize(next.subject)) continue
    if (asset.category === 'character' &&
        (!subject || previous.roles.get(subject)?.size !== 1 || current.roles.get(subject)?.size !== 1)) continue
    ids.set(asset.id, next.id)
  }
  return ids
}

/** Keep image receipts attached to the files, never carry pending requests, failures,
 * previous card prompts, or a prior decision about what to make next. */
function carryImages(record: StoredImages, ids: Map<string, string>): StoredImages {
  const { selected, provisional, history, turnaroundSources, writingByImage, editedPrompts } = record
  const sourcesByImage = record.sourcesByImage && Object.fromEntries(
    Object.entries(record.sourcesByImage).map(([key, sources]) => [key, sources.map(source => {
      if (!source.sourceId) return source
      const sourceId = ids.get(source.sourceId)
      return sourceId ? { ...source, sourceId } : { ...source, sourceId: null, pinned: true as const }
    })]))
  return {
    status: selected ? 'ready' : 'review', history, selected, provisional,
    ...(!selected && record.finalDemoted && { finalDemoted: true }),
    turnaroundSources, writingByImage, editedPrompts, sourcesByImage,
  }
}

export function replacementImages(incoming: DramaLibrary, doc: Record<string, unknown> | null, keep: boolean) {
  const records = (doc?.generation ?? {}) as Record<string, StoredImages>
  if (Object.values(records).some(r => r.status === 'running' || r.status === 'recoverable'))
    throw new Error('还有正在生成或等待找回的图片。请先完成这些任务，再执行整剧替换。')
  const generation: Record<string, StoredImages> = {}
  const images = new Set<string>()
  let unmatchedCards = 0
  if (keep && doc) {
    const previous = doc.library as DramaLibrary
    const ids = alignCards(previous, incoming)
    for (const asset of previous.assets) {
      const record = records[asset.id]
      if (!active(asset) || !record) continue
      const versions = [record.selected, record.provisional, ...record.history]
      if (!versions.some(Boolean)) continue
      const id = ids.get(asset.id)
      if (!id) { unmatchedCards++; continue }
      generation[id] = carryImages(record, ids)
      for (const image of versions) if (image) images.add(image.mediaKey)
    }
  }
  return { generation, preservedCards: Object.keys(generation).length, preservedImages: images.size, unmatchedCards }
}

/** The normal one-step recovery file rolls forward on the next edit. Keep a
 * separate pre-replacement backup so unrelated or ambiguous images are recoverable. */
function backupPrevious(root: string, projectId: string, current: DramaDocumentSnapshot) {
  if (!current.document) return
  const stamp = new Date().toISOString().replace(/[:.]/gu, '-')
  const name = '整剧替换前-' + stamp + '-r' + current.revision + '-' + randomUUID().slice(0, 8)
  try {
    const bytes = buildDramaBackup(root, projectId)
    const relative = 'exports/资产库备份/' + name + '.zip'
    const file = resolveWorkspaceRelativePath(root, relative)
    fs.mkdirSync(path.dirname(file), { recursive: true })
    const fd = fs.openSync(file, 'wx')
    try {
      fs.writeFileSync(fd, bytes)
      fs.fsyncSync(fd)
    } catch (error) {
      fs.closeSync(fd)
      fs.rmSync(file, { force: true })
      throw error
    }
    fs.closeSync(fd)
    return relative
  } catch (error) {
    // Source media is content-addressed and never removed by replacement. A project
    // larger than the portable ZIP format can still preserve its entire local index.
    if (error instanceof Error && /^资产备份超过/u.test(error.message)) {
      const relative = '.oxlyc/drama-replacements/' + name + '.json'
      writeJsonFileAtomic(resolveWorkspaceRelativePath(root, relative), { version: 1, projectId, ...current })
      return relative
    }
    throw new Error('替换前备份失败，原资产库未改动。请确认项目可写、空间充足且原图可用。', { cause: error })
  }
}

export function replacementDocument(root: string, current: DramaDocumentSnapshot, task: AnalysisTask,
  library: DramaLibrary, script: string, canvases: SceneCanvasEntry[], mode: 'replace' | 'replace-keep-images') {
  const doc = current.document
  const { generation, ...stats } = replacementImages(library, doc, mode === 'replace-keep-images')
  const backupName = backupPrevious(root, task.projectId, current)
  const replacement: Replacement = {
    mode, taskId: task.taskId, revision: task.revision, libraryRevision: current.revision + 1,
    stats: { ...stats, ...(backupName && { backupName }) },
  }
  const skillSource = task.status === 'ready' && task.html && task.raw ? {
    raw: task.raw, html: task.html, script, sourceChecked: true, skillId: task.skillId,
    sha256: task.skillSha, version: task.skillVersion, promptSource: task.promptSource, promptSkillId: task.promptSkillId,
  } : undefined
  const oldScript = doc?.importedScript ?? (doc?.skillSource as { script?: string } | undefined)?.script
  const sameScript = typeof oldScript === 'string' && oldScript.replace(/\s/gu, '') === script.replace(/\s/gu, '')
  const links = sameScript ? doc?.sceneCanvases as Record<string, string> | undefined : undefined
  return {
    version: 1, library, layout: {}, generation, replacement, appliedAnalysisTasks: [task.taskId],
    importedScript: script, ...(skillSource && { importedBreakdown: true, skillSource }),
    ...((doc?.imagePromptLanguage === 'en' || doc?.imagePromptLanguage === 'zh') && { imagePromptLanguage: doc.imagePromptLanguage }),
    sceneCanvases: linkKnownCanvases(library.scenes, canvases, links),
  }
}

/** A lost reply can be retried without another backup or write. A later edit or
 * import is a different library revision and requires a fresh explicit decision. */
export function priorReplacement(current: DramaDocumentSnapshot, task: AnalysisTask, mode: AnalysisPublicationReceipt['mode']) {
  const item = current.document?.replacement as Replacement | undefined
  if (item?.taskId !== task.taskId || item.revision !== task.revision || item.mode !== mode ||
      item.libraryRevision !== current.revision || !item.stats) return
  const { preservedCards, preservedImages, unmatchedCards, backupName } = item.stats
  if (![preservedCards, preservedImages, unmatchedCards].every(n => Number.isSafeInteger(n) && n >= 0)) return
  return { preservedCards, preservedImages, unmatchedCards, ...(typeof backupName === 'string' && { backupName }) }
}
