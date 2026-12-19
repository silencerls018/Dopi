import { normalizeTimeline } from '../timeline/timelineMath'
import { normalizeWorkbenchDocument } from '../workbenchPersistence'
import {
  createDefaultWorkbenchProjectPayload,
  workbenchProjectPayloadSchema,
  workbenchProjectRecordSchema,
  type WorkbenchProjectPayload,
  type WorkbenchProjectRecordV1,
  type WorkbenchProjectSummary,
} from './projectRecordSchema'
import { normalizeCategories } from './projectCategories'
import i18n from '../../i18n'

// 封面派生已收口到 ./projectCoverDerive（媒体类型分流版，2026-08-01）：
// 旧 extractCanvasThumbnailUrls / extractThumbnailUrlsFromRaw 对视频/音频结果也取 url 塞
// 进 <img>，纯导入视频项目封面必「加载失败」。派生真相源与 main 侧等价关系见那边头注释。

export function normalizeSummary(input: unknown): WorkbenchProjectSummary | null {
  if (!input || typeof input !== 'object') return null
  const raw = input as Record<string, unknown>
  const id = typeof raw.id === 'string' ? raw.id.trim() : ''
  const name = typeof raw.name === 'string' && raw.name.trim() ? raw.name.trim() : i18n.t('runtime.project.untitled')
  const updatedAt = typeof raw.updatedAt === 'number' && Number.isFinite(raw.updatedAt) ? raw.updatedAt : Date.now()
  const createdAt = typeof raw.createdAt === 'number' && Number.isFinite(raw.createdAt) ? raw.createdAt : updatedAt
  if (!id) return null
  return {
    id,
    name,
    updatedAt,
    createdAt,
    ...(typeof raw.revision === 'number' && Number.isInteger(raw.revision) && raw.revision >= 0
      ? { revision: raw.revision }
      : {}),
    ...(typeof raw.savedAt === 'number' && Number.isFinite(raw.savedAt) ? { savedAt: raw.savedAt } : {}),
    ...(typeof raw.thumbStyle === 'string' && raw.thumbStyle.trim() ? { thumbStyle: raw.thumbStyle.trim() } : {}),
    ...(typeof raw.thumbnail === 'string' && raw.thumbnail.trim() ? { thumbnail: raw.thumbnail.trim() } : {}),
    ...(Array.isArray(raw.thumbnailUrls) && raw.thumbnailUrls.length
      ? {
          thumbnailUrls: raw.thumbnailUrls.filter((u): u is string => typeof u === 'string'),
        }
      : {}),
    ...(typeof raw.seedKey === 'string' && raw.seedKey.trim() ? { seedKey: raw.seedKey.trim() } : {}),
    ...(raw.source === 'native' || raw.source === 'folder' ? { source: raw.source } : {}),
    ...(typeof raw.rootPath === 'string' && raw.rootPath.trim()
      ? { rootPath: raw.rootPath.trim() }
      : typeof raw.lastKnownRootPath === 'string' && raw.lastKnownRootPath.trim()
        ? { rootPath: raw.lastKnownRootPath.trim() }
        : {}),
    ...(typeof raw.missing === 'boolean' ? { missing: raw.missing } : {}),
  }
}

export function normalizePayload(input: unknown): WorkbenchProjectPayload {
  const parsed = workbenchProjectPayloadSchema.safeParse(input)
  if (!parsed.success) {
    throw new Error(i18n.t('runtime.project.corruptPayload'))
  }
  const payload = parsed.data
  return {
    workbenchDocument: normalizeWorkbenchDocument(payload.workbenchDocument),
    timeline: normalizeTimeline(payload.timeline),
    generationCanvas: payload.generationCanvas,
    generationCanvases: payload.generationCanvases,
    activeGenerationCanvasId: payload.activeGenerationCanvasId,
    audioAssetNames: payload.audioAssetNames,
    categories: normalizeCategories(payload.categories),
    generationCanvasLastSeq: payload.generationCanvasLastSeq,
    // P0-6:分镜方案随项目持久化(normalizePayload 是字段重建式,不透传 → 必须显式带上,否则切项目/重载丢)。
    storyboardPlan: payload.storyboardPlan ?? null,
    // 卡片回看:落画布状态随项目持久化(老项目无字段 → false 当草稿)。
    storyboardPlanCommitted: payload.storyboardPlanCommitted ?? false,
    directorPromptArchive: payload.directorPromptArchive ?? [],
  }
}

// A folder can be renamed before its first canvas is saved. A rename increments revision.
function isEmptyWorkspace(raw: unknown, id: string): boolean {
  if (!raw || typeof raw !== 'object') return false
  const record = raw as Record<string, unknown>
  if (record.version !== 2 || record.id !== id) return false
  if ('generationCanvas' in record || 'timeline' in record || 'workbenchDocument' in record) return false
  const payload = record.payload
  if (payload === undefined) return (record.revision ?? 0) === 0
  if (!payload || typeof payload !== 'object' || Array.isArray(payload)) return false
  return Object.keys(payload).every(key => ['rootPath', 'name', 'id', 'draft', 'seedKey', 'parentPath'].includes(key))
}

export function normalizeRecord(summary: WorkbenchProjectSummary, raw: unknown): WorkbenchProjectRecordV1 {
  const parsed = workbenchProjectRecordSchema.safeParse(raw)
  if (parsed.success && parsed.data.id === summary.id) {
    return { ...parsed.data, payload: normalizePayload(parsed.data.payload) }
  }
  if (isEmptyWorkspace(raw, summary.id)) {
    return { ...summary, version: 1, payload: createDefaultWorkbenchProjectPayload() }
  }
  throw new Error(i18n.t('runtime.project.corruptRecord', { id: summary.id }))
}

export function createProjectRecord(
  summary: WorkbenchProjectSummary,
  payload?: Partial<WorkbenchProjectPayload>,
): WorkbenchProjectRecordV1 {
  return {
    ...summary,
    revision: summary.revision ?? 0,
    savedAt: summary.savedAt ?? summary.updatedAt,
    version: 1,
    payload: {
      ...createDefaultWorkbenchProjectPayload(),
      ...(payload || {}),
    },
  }
}

export function seedDocFromMarkdown(markdown: string): unknown {
  const lines = markdown.split(/\r?\n/)
  const blocks: Array<Record<string, unknown>> = []
  for (const line of lines) {
    const trimmed = line.replace(/\s+$/, '')
    if (!trimmed) continue
    if (trimmed.startsWith('# ')) {
      blocks.push({
        type: 'heading',
        attrs: { level: 1 },
        content: [{ type: 'text', text: trimmed.slice(2) }],
      })
    } else if (trimmed.startsWith('## ')) {
      blocks.push({
        type: 'heading',
        attrs: { level: 2 },
        content: [{ type: 'text', text: trimmed.slice(3) }],
      })
    } else {
      blocks.push({
        type: 'paragraph',
        content: [{ type: 'text', text: trimmed }],
      })
    }
  }
  return { type: 'doc', content: blocks }
}
