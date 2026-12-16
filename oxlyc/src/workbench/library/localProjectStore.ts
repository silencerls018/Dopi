import React from 'react'
import useSWR, { mutate } from 'swr'
import {
  createLocalProject as createProjectRecord,
  deleteLocalProject as deleteProjectRecord,
  listLocalProjects as listProjectRecords,
  listLocalProjectsAsync as listProjectRecordsAsync,
  readLocalProject,
  readLocalProjectAsync,
  renameLocalProject as renameProjectRecord,
  saveLocalProject as saveProjectRecord,
  saveLocalProjectAsync as saveProjectPayloadAsync,
  saveLocalProjectRecordAsync as saveProjectRecordAsync,
} from '../project/projectRepository'
import type {
  WorkbenchProjectPayload,
  WorkbenchProjectRecordV1 as LocalProjectRecord,
  WorkbenchProjectSummary as LocalProjectSummary,
} from '../project/projectRecordSchema'
import { deriveProjectCoverFromRaw } from '../project/projectCoverDerive'
import { refreshAllProjectAssets } from '../assets/useAllProjectAssets'
import { getDesktopBridge } from '../../desktop/bridge'
import { scheduleAfterWindowReturn } from '../common/scheduleAfterWindowReturn'
import i18n from '../../i18n'

const LOCAL_PROJECTS_SWR_KEY = 'oxlyc:local-projects:v1'

function toProjectSummary(record: LocalProjectRecord): LocalProjectSummary {
  // 封面从 record 内容现场派生（与 list 同语义、单一来源）：桌面 save 返回的 record 会被
  // manifest schema strip 掉缩略图字段，抄 record.thumbnail 会让保存后的卡片封面闪空；
  // 且视频兜底封面（coverVideoUrl）本就是 transient、只能派生拿到。
  const cover = deriveProjectCoverFromRaw(record)
  return {
    id: record.id,
    name: record.name,
    createdAt: record.createdAt,
    updatedAt: record.updatedAt,
    revision: record.revision,
    savedAt: record.savedAt,
    thumbStyle: record.thumbStyle,
    ...(cover.imageUrls.length ? { thumbnail: cover.imageUrls[0], thumbnailUrls: cover.imageUrls } : {}),
    ...(cover.videoUrl ? { coverVideoUrl: cover.videoUrl } : {}),
    seedKey: record.seedKey,
    source: record.source,
    rootPath: record.rootPath,
    missing: record.missing,
  }
}

function sortProjectSummaries(items: LocalProjectSummary[]): LocalProjectSummary[] {
  return [...items].sort((left, right) => right.updatedAt - left.updatedAt)
}

function publishLocalProjectRecord(record: LocalProjectRecord): void {
  const summary = toProjectSummary(record)
  void mutate<LocalProjectSummary[]>(
    LOCAL_PROJECTS_SWR_KEY,
    (current) => {
      if (!Array.isArray(current)) return undefined
      const items = current
      const index = items.findIndex((project) => project.id === summary.id)
      if (index < 0) return sortProjectSummaries([summary, ...items])
      if ((items[index].revision ?? 0) > (summary.revision ?? 0)) return current
      const next = [...items]
      next[index] = { ...summary, rootPath: summary.rootPath ?? items[index].rootPath, source: summary.source ?? items[index].source }
      return sortProjectSummaries(next)
    },
    // If the list has not loaded yet, let the asynchronous fetch fill in other projects.
    { revalidate: (data) => data === undefined },
  ).catch(() => { /* List refresh failure must not turn a successful save into an error. */ })
}

function unpublishLocalProject(projectId: string): void {
  void mutate<LocalProjectSummary[]>(
    LOCAL_PROJECTS_SWR_KEY,
    (current) => {
      if (!Array.isArray(current)) return undefined
      const items = current
      return items.filter((project) => project.id !== projectId)
    },
    { revalidate: (data) => data === undefined },
  ).catch(() => { /* Keep the previous list if refresh fails. */ })
}

export function listLocalProjects(): LocalProjectSummary[] {
  return listProjectRecords()
}

export function useLocalProjects(deferFocusRefresh = false): {
  projects: LocalProjectSummary[]
  refreshProjects: () => void
} {
  const { data, mutate: mutateProjects } = useSWR<LocalProjectSummary[]>(
    LOCAL_PROJECTS_SWR_KEY,
    () => listProjectRecordsAsync(),
    {
      revalidateOnMount: true,
      revalidateIfStale: false,
      // 从 Claude Code/外部 MCP 切回 oxlyc 聚焦时重读列表——外部新建的项目立刻出现（治「看不到新建项目」）。
      revalidateOnFocus: !deferFocusRefresh,
      revalidateOnReconnect: false,
    },
  )
  const refreshProjects = React.useCallback(() => {
    void mutateProjects().catch(() => { /* SWR retains the previous list on failure. */ })
  }, [mutateProjects])
  React.useEffect(() => {
    if (!deferFocusRefresh) return
    // The studio needs the list for its project switcher, but other projects'
    // summaries can wait for this canvas and its own assets to start rendering.
    let cancel: (() => void) | undefined
    let timer: ReturnType<typeof setTimeout> | undefined
    let lastRefresh = -Infinity
    const clear = () => { cancel?.(); clearTimeout(timer) }
    const onReturn = () => {
      clear()
      if (document.hidden) return
      cancel = scheduleAfterWindowReturn(() => {
        // Match SWR's default focus throttle, retaining the latest external edit.
        timer = setTimeout(() => {
          lastRefresh = performance.now()
          refreshProjects()
        }, Math.max(250, 5000 - (performance.now() - lastRefresh)))
      })
    }
    window.addEventListener('focus', onReturn)
    document.addEventListener('visibilitychange', onReturn)
    return () => {
      clear()
      window.removeEventListener('focus', onReturn)
      document.removeEventListener('visibilitychange', onReturn)
    }
  }, [deferFocusRefresh, refreshProjects])
  return {
    projects: data ?? [],
    refreshProjects,
  }
}

export function createLocalProject(name?: string, templateId?: string, options: { rootPath?: string; parentPath?: string; seedKey?: string } = {}): LocalProjectRecord {
  const record = createProjectRecord(name, templateId, options)
  publishLocalProjectRecord(record)
  refreshAllProjectAssets(record.id)
  return record
}

export { readLocalProject, readLocalProjectAsync }

export async function saveLocalProjectAsync(
  projectId: string, state: WorkbenchProjectPayload, name?: string,
): Promise<LocalProjectRecord> {
  const record = await saveProjectPayloadAsync(projectId, state, name)
  publishLocalProjectRecord(record)
  return record
}

export function saveLocalProject(
  projectId: string,
  state: WorkbenchProjectPayload,
  name?: string,
): LocalProjectRecord {
  const record = saveProjectRecord(projectId, state, name)
  publishLocalProjectRecord(record)
  return record
}

export async function renameLocalProject(projectId: string, name: string) {
  const bridge = getDesktopBridge()
  if (!bridge) {
    const record = renameProjectRecord(projectId, name)
    if (record) publishLocalProjectRecord(record)
    return record
  }
  if (!bridge.projects.rename) throw new Error(i18n.t('studio.renameFolderUnavailable'))
  const { id, name: savedName, rootPath, revision, updatedAt, savedAt } = await bridge.projects.rename(projectId, name)
  const patch = { id, name: savedName, rootPath, revision, updatedAt, savedAt }
  await mutate<LocalProjectSummary[]>(LOCAL_PROJECTS_SWR_KEY, current => current && sortProjectSummaries(
    current.map(project => project.id === id && (project.revision ?? 0) <= revision ? { ...project, ...patch } : project),
  ), { revalidate: data => data === undefined }).catch(() => { /* A failed list refresh does not undo the disk rename. */ })
  return patch
}

export async function deleteLocalProject(projectId: string): Promise<{ preservedPath?: string }> {
  const result = await deleteProjectRecord(projectId)
  unpublishLocalProject(projectId)
  refreshAllProjectAssets(projectId)
  return result
}

export async function saveLocalProjectRecordAsync(record: LocalProjectRecord): Promise<LocalProjectRecord> {
  const saved = await saveProjectRecordAsync(record)
  publishLocalProjectRecord(saved)
  return saved
}

export type {
  LocalProjectRecord,
  LocalProjectSummary,
}
