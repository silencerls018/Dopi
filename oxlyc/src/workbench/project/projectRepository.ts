import {
  workbenchProjectRecordSchema,
  type WorkbenchProjectPayload,
  type WorkbenchProjectRecordV1,
  type WorkbenchProjectSummary,
} from './projectRecordSchema'
import { assertWorkbenchProjectMediaUrlsPersistable } from './projectMediaValidation'
import { getDesktopBridge } from '../../desktop/bridge'
import { buildTemplateCategories, getProjectTemplate } from '../library/projectTemplates'
import { createDefaultWorkbenchDocument } from '../workbenchTypes'
import {
  PROJECT_BACKUP_PREFIX,
  PROJECT_INDEX_KEY,
  PROJECT_RECORD_PREFIX,
  projectBackupIndexKey,
  projectBackupKey,
  projectRecordKey,
  readJson,
  readStoredProject,
  readStorageKeys,
  removeStorageKey,
  writeJson,
} from './projectStorage'
import {
  createProjectRecord,
  normalizePayload,
  normalizeRecord,
  normalizeSummary,
  seedDocFromMarkdown,
} from './projectNormalize'
import { deriveProjectCoverFromNodes, deriveProjectCoverFromRaw, type ProjectCover } from './projectCoverDerive'
import i18n, { getAppLocale } from '../../i18n'

// 重导出：实现已拆到 projectStorage（localStorage 原语 + 配额错误），
// 但 projectRepository 对外公共导出面保持不变。
export { ProjectStorageQuotaError } from './projectStorage'

function createProjectId(): string {
  return `project-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`
}

function formatDefaultProjectName(): string {
  const time = new Date().toLocaleString(getAppLocale(), {
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
  })
  return i18n.t('runtime.project.untitledWithTime', { time })
}

function readIndex(): WorkbenchProjectSummary[] {
  const raw = readJson(PROJECT_INDEX_KEY)
  if (!Array.isArray(raw)) return []
  return raw
    .flatMap((item): WorkbenchProjectSummary[] => {
      const summary = normalizeSummary(item)
      return summary ? [summary] : []
    })
    .sort((a, b) => b.updatedAt - a.updatedAt)
}

// Read just the requested record on open/save. A stale index must never hide newer edits.
function readBrowserProject(id: string) {
  const record = readStoredProject(id)
  if (!record) return null
  if (record.id !== id || record.version !== 1) {
    throw new Error(i18n.t('runtime.project.corruptRecord', { id }))
  }
  return record
}

function writeBrowserProject(record: WorkbenchProjectRecordV1, previous = readBrowserProject(record.id)) {
  const { id } = record
  // Keep one previous revision. The per-revision copy duplicated the entire payload on each save.
  if (previous) {
    if (!workbenchProjectRecordSchema.safeParse(previous).success) throw new Error(i18n.t('runtime.project.corruptRecord', { id }))
    writeJson(projectBackupKey(id), previous)
  }
  writeJson(projectRecordKey(id), record)
  writeJson(PROJECT_INDEX_KEY, [normalizeSummary(record), ...readIndex().filter(item => item.id !== id)])
  return record
}

/** 封面字段统一从现场派生的 ProjectCover 铺进 summary（imageUrls 才进 thumbnail 字段；视频兜底走 coverVideoUrl）。 */
function summaryCoverFields(cover: ProjectCover): Pick<WorkbenchProjectSummary, 'thumbnail' | 'thumbnailUrls' | 'coverVideoUrl'> {
  return {
    ...(cover.imageUrls.length ? { thumbnail: cover.imageUrls[0], thumbnailUrls: cover.imageUrls } : {}),
    ...(cover.videoUrl ? { coverVideoUrl: cover.videoUrl } : {}),
  }
}

export function listLocalProjects(): WorkbenchProjectSummary[] {
  const desktop = getDesktopBridge()
  if (desktop) {
    return (desktop.projects.list() as WorkbenchProjectSummary[]).sort((a, b) => b.updatedAt - a.updatedAt)
  }
  const byId = new Map(readIndex().map(item => [item.id, item]))
  for (const key of readStorageKeys()) {
    if (!key.startsWith(PROJECT_RECORD_PREFIX)) continue
    const id = key.slice(PROJECT_RECORD_PREFIX.length)
    const raw = readJson(key)
    if (!raw || typeof raw !== 'object' || !('version' in raw) || raw.version !== 1) {
      byId.delete(id)
      continue
    }
    const summary = normalizeSummary(raw)
    if (!summary || summary.id !== id) {
      byId.delete(id)
      continue
    }
    const { thumbnail: _t, thumbnailUrls: _ts, ...rest } = summary
    byId.set(id, { ...rest, ...summaryCoverFields(deriveProjectCoverFromRaw(raw)) })
  }
  return [...byId.values()].sort((a, b) => b.updatedAt - a.updatedAt)
}

/** Desktop list refreshes must not block the renderer waiting for manifest IO. */
export async function listLocalProjectsAsync(): Promise<WorkbenchProjectSummary[]> {
  const desktop = getDesktopBridge()
  if (desktop?.projects.listAsync) {
    const projects = await desktop.projects.listAsync() as WorkbenchProjectSummary[]
    return [...projects].sort((a, b) => b.updatedAt - a.updatedAt)
  }
  return listLocalProjects()
}

export function createLocalProject(
  name?: string,
  templateId?: string,
  options: { rootPath?: string; parentPath?: string; seedKey?: string } = {},
): WorkbenchProjectRecordV1 {
  const now = Date.now()
  const template = getProjectTemplate(templateId || null)
  // 草稿态：用户手动「新建空白」（无 seedKey 播种、无 rootPath 外部绑定）零编辑会被启动 GC 回收。
  // example（seedKey）/打开文件夹（rootPath）不打标记，永不被回收。
  const isDraft = !options.seedKey?.trim() && !options.rootPath?.trim() && !options.parentPath
  const summary: WorkbenchProjectSummary = {
    id: createProjectId(),
    name: typeof name === 'string' && name.trim() ? name.trim() : formatDefaultProjectName(),
    createdAt: now,
    updatedAt: now,
    revision: 0,
    savedAt: now,
    ...(options.seedKey?.trim() ? { seedKey: options.seedKey.trim() } : {}),
    ...(isDraft ? { draft: true } : {}),
  }
  const docDefaults = createDefaultWorkbenchDocument()
  const seededDocument = template.seedDocument
    ? {
        ...docDefaults,
        contentJson: seedDocFromMarkdown(template.seedDocument),
        updatedAt: now,
      }
    : docDefaults
  const record = createProjectRecord(summary, {
    workbenchDocument: seededDocument,
    categories: buildTemplateCategories(template),
  })
  const desktop = getDesktopBridge()
  if (desktop) {
    return desktop.projects.create(options.parentPath ? { ...record, parentPath: options.parentPath } : record) as WorkbenchProjectRecordV1
  }
  return writeBrowserProject(record)
}

export function readLocalProject(projectId: string): WorkbenchProjectRecordV1 | null {
  const id = String(projectId || '').trim()
  if (!id) return null
  const desktop = getDesktopBridge()
  if (desktop) {
    const record = desktop.projects.read(id)
    return record ? normalizeRecord(normalizeSummary(record) || (record as WorkbenchProjectSummary), record) : null
  }
  const record = readBrowserProject(id)
  if (!record) {
    if (!readIndex().some(item => item.id === id)) return null
    throw new Error(i18n.t('runtime.project.recordMissing', { id }))
  }
  return normalizeRecord(normalizeSummary(record)!, record)
}

export async function readLocalProjectAsync(projectId: string): Promise<WorkbenchProjectRecordV1 | null> {
  const id = String(projectId || '').trim()
  if (!id) return null
  const desktop = getDesktopBridge()
  if (desktop?.projects.readAsync) {
    const record = await desktop.projects.readAsync(id)
    return record ? normalizeRecord(normalizeSummary(record) || (record as WorkbenchProjectSummary), record) : null
  }
  return readLocalProject(id)
}

function prepareProjectSave(id: string, state: WorkbenchProjectPayload, raw: unknown, name?: string) {
  const existing = normalizeSummary(raw)
  if (existing && existing.id !== id) throw new Error(i18n.t('runtime.project.corruptRecord', { id }))
  const now = Date.now()
  const cover = deriveProjectCoverFromNodes(state.generationCanvas.nodes)
  const record: WorkbenchProjectRecordV1 = {
    id, version: 1,
    name: name?.trim() || existing?.name || i18n.t('runtime.project.untitled'),
    createdAt: existing?.createdAt || now, updatedAt: now, savedAt: now,
    revision: (existing?.revision ?? 0) + 1,
    ...(existing?.thumbStyle ? { thumbStyle: existing.thumbStyle } : {}),
    ...(existing?.seedKey ? { seedKey: existing.seedKey } : {}),
    ...(cover.imageUrls.length ? { thumbnail: cover.imageUrls[0], thumbnailUrls: cover.imageUrls } : {}),
    payload: normalizePayload(state),
  }
  assertWorkbenchProjectMediaUrlsPersistable(record)
  return record
}

const pendingAsyncSaves = new Map<string, Promise<WorkbenchProjectRecordV1>>()
const syncSaveFences = new Map<string, { record?: WorkbenchProjectRecordV1 }>()

export async function saveLocalProjectAsync(
  projectId: string, state: WorkbenchProjectPayload, name?: string,
): Promise<WorkbenchProjectRecordV1> {
  const id = projectId.trim()
  if (!id) throw new Error('projectId is required')
  const desktop = getDesktopBridge()
  if (!desktop?.projects.readAsync || !desktop.projects.saveAsync) return saveLocalProject(id, state, name)
  const fence = syncSaveFences.get(id)
  const superseded = () => {
    const current = syncSaveFences.get(id)
    if (current === fence) return null
    if (!current?.record) throw new Error('A newer synchronous project save failed')
    return current.record
  }
  const previous = pendingAsyncSaves.get(id)
  const job = (async () => {
    if (previous) await previous.catch(() => {})
    const replaced = superseded()
    if (replaced) return replaced
    const raw = await desktop.projects.readAsync!(id)
    const afterRead = superseded()
    if (afterRead) return afterRead
    const record = prepareProjectSave(id, state, raw, name)
    const saved = await desktop.projects.saveAsync!(id, { ...record, preserveProjectName: !name }) as WorkbenchProjectRecordV1
    return superseded() ?? saved
  })()
  pendingAsyncSaves.set(id, job)
  try { return await job } finally {
    if (pendingAsyncSaves.get(id) === job) {
      pendingAsyncSaves.delete(id)
      syncSaveFences.delete(id)
    }
  }
}

export function saveLocalProject(
  projectId: string,
  state: WorkbenchProjectPayload,
  name?: string,
): WorkbenchProjectRecordV1 {
  const id = String(projectId || '').trim()
  if (!id) throw new Error('projectId is required')
  const desktop = getDesktopBridge()
  const fence: { record?: WorkbenchProjectRecordV1 } = {}
  if (pendingAsyncSaves.has(id)) syncSaveFences.set(id, fence)
  const previous = desktop ? null : readBrowserProject(id)
  const record = prepareProjectSave(id, state, desktop ? desktop.projects.read(id) : previous, name)
  const saved = desktop
    ? desktop.projects.save(id, { ...record, preserveProjectName: !name }) as WorkbenchProjectRecordV1
    : writeBrowserProject(record, previous)
  fence.record = saved
  return saved
}

/**
 * 只改项目名（列表页「双击改名」的后端）——不动 id/目录/画布/时间轴/分类/分镜方案。
 *
 * 关键：读盘上**完整 record** 再存回，**绝不经 saveLocalProject 的三部分窄接口**——那会让
 * normalizePayload（字段重建式）把 categories 重置为内置默认、丢掉 storyboardPlan（数据损坏，
 * 违反 never-wipe-user-data 铁律）。列表页改的是**任意项目**（可能没打开），更不能拿当前内存
 * 状态覆盖它。空名/未变 → no-op 返回原 record。
 */
export function renameLocalProject(projectId: string, name: string): WorkbenchProjectRecordV1 | null {
  const id = String(projectId || '').trim()
  if (!id) return null
  const record = readLocalProject(id)
  if (!record) return null
  const nextName = String(name || '').trim()
  if (!nextName || nextName === record.name) return record
  const now = Date.now()
  const next: WorkbenchProjectRecordV1 = {
    ...record,
    name: nextName,
    updatedAt: now,
    savedAt: now,
    revision: (record.revision ?? 0) + 1,
    // payload 原样保留（含 categories/storyboardPlan/画布/时间轴，零丢失）——只换 name 与时间戳。
  }
  assertWorkbenchProjectMediaUrlsPersistable(next)
  const desktop = getDesktopBridge()
  if (desktop) return desktop.projects.save(id, next) as WorkbenchProjectRecordV1
  return writeBrowserProject(next)
}

export async function deleteLocalProject(projectId: string): Promise<{ preservedPath?: string }> {
  const id = String(projectId || '').trim()
  if (!id) throw new Error('projectId is required')
  const desktop = getDesktopBridge()
  let preservedPath: string | undefined
  if (desktop) {
    const result = desktop.projects.deleteAsync
      ? await desktop.projects.deleteAsync(id)
      : desktop.projects.delete(id)
    preservedPath = (result as { preservedPath?: string }).preservedPath
  }
  removeStorageKey(projectRecordKey(id))
  removeStorageKey(projectBackupIndexKey(id))
  for (const key of readStorageKeys()) {
    if (key.startsWith(`${PROJECT_BACKUP_PREFIX}${id}:`)) {
      removeStorageKey(key)
    }
  }
  writeJson(PROJECT_INDEX_KEY, readIndex().filter(item => item.id !== id))
  return preservedPath ? { preservedPath } : {}
}

/** 保存任意（不一定当前打开）项目的完整 record；用于项目库里的场次管理，payload 原样保留。 */
export async function saveLocalProjectRecordAsync(record: WorkbenchProjectRecordV1): Promise<WorkbenchProjectRecordV1> {
  const id = String(record.id || '').trim()
  if (!id) throw new Error('projectId is required')
  const now = Date.now()
  const next: WorkbenchProjectRecordV1 = {
    ...record,
    updatedAt: now,
    savedAt: now,
    revision: (record.revision ?? 0) + 1,
  }
  assertWorkbenchProjectMediaUrlsPersistable(next)
  const desktop = getDesktopBridge()
  if (desktop) {
    const saved = desktop.projects.saveAsync
      ? await desktop.projects.saveAsync(id, { ...next, preserveProjectName: true })
      : await Promise.resolve(desktop.projects.save(id, { ...next, preserveProjectName: true }))
    return normalizeRecord(normalizeSummary(saved) || next, saved)
  }
  return writeBrowserProject(next)
}
