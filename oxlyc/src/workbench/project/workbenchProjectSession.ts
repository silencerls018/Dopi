import { useGenerationCanvasStore } from '../generationCanvas/store/generationCanvasStore'
import { canvasInteractionBusy } from '../generationCanvas/components/canvasInteractionQuiet'
import { useWorkbenchStore } from '../workbenchStore'
import { emitCanvasGesture, getCanvasEventLastSeq, seedCanvasEventLastSeq } from '../generationCanvas/events/canvasEventEmitter'
import { getDesktopBridge } from '../../desktop/bridge'
import type { WorkbenchProjectPayload, WorkbenchProjectRecordV1 } from './projectRecordSchema'
import { hydrateProjectCanvases, serializeProjectCanvases, useProjectCanvasStore } from './projectCanvasStore'
import { useDirectorPromptArchiveStore } from '../creation/directorPromptArchiveStore'
import { getDesktopActiveProjectId } from '../../desktop/activeProject'
import { applyCanvasEvent } from '../generationCanvas/events/canvasEventReducer'
import { createProjectSaveStatusTracker } from './projectSaveStatus'
import { releaseCanvasPreviewResources } from '../../media/canvasPerformanceStore'

export function readCurrentWorkbenchProjectPayload(): WorkbenchProjectPayload {
  const workbench = useWorkbenchStore.getState()
  const generation = useGenerationCanvasStore.getState()
  const generationCanvas = generation.readDocumentSnapshot()
  return {
    workbenchDocument: workbench.workbenchDocument,
    timeline: workbench.timeline,
    // S5-b-0:持久化走 document 视图(选区是会话态不进项目文件)
    generationCanvas,
    ...serializeProjectCanvases(),
    categories: workbench.categories,
    // S5-b-1:尾部重放游标(append 回执维护;回执延迟导致略旧也安全——reducer 幂等)
    generationCanvasLastSeq: getCanvasEventLastSeq(),
    // P0-6:分镜方案随项目落盘(此前纯内存→切项目/重载蒸发)。
    storyboardPlan: workbench.storyboardPlan,
    // 卡片回看:落画布状态随项目落盘(草稿/已落画布),否则重开项目分不清卡片该显哪态。
    storyboardPlanCommitted: workbench.storyboardPlanCommitted,
    directorPromptArchive: useDirectorPromptArchiveStore.getState().entries,
  }
}

export function restoreWorkbenchProjectPayload(payload: WorkbenchProjectPayload, projectId = ''): void {
  if (useProjectCanvasStore.getState().projectId !== projectId) releaseCanvasPreviewResources()
  useWorkbenchStore.getState().setWorkbenchDocument(payload.workbenchDocument)
  useWorkbenchStore.getState().setTimeline(payload.timeline)
  useWorkbenchStore.getState().setCategories(payload.categories)
  // P0-6:分镜方案随项目恢复。restore 在 hydrate 里先于 swapCreationAiProject 跑,故由它负责
  // 载入本项目方案(swap 不再清,见 workbenchStore),老项目无字段则置 null。
  // 用 hydrateStoryboardPlan(非 setStoryboardPlan):载入不自动展开编辑器、不标脏。
  useWorkbenchStore.getState().hydrateStoryboardPlan(payload.storyboardPlan ?? null, payload.storyboardPlanCommitted ?? false)
  useDirectorPromptArchiveStore.getState().hydrate(payload.directorPromptArchive ?? [])
  useGenerationCanvasStore.getState().restoreSnapshot(hydrateProjectCanvases(projectId, payload))
}

/**
 * S5-b-1 崩溃恢复:restore 之后调——重放快照没盖到的事件尾巴,再以"含尾巴的后态"
 * 发 genesis(顺序铁律:genesis 在尾部重放之后,否则磁盘日志最终态丢尾巴)。
 * 老项目(payload 无 lastSeq 字段)跳过重放只发 genesis——不拿整本日志去覆盖快照。
 */
export async function replayCanvasEventTailAndSealGenesis(
  projectId: string,
  payload: WorkbenchProjectPayload,
): Promise<void> {
  const opening = useProjectCanvasStore.getState()
  const stillOpening = () => {
    const current = useProjectCanvasStore.getState()
    return current.projectId === projectId && current.activeCanvasId === opening.activeCanvasId
      && current.canvases === opening.canvases
  }
  if (!stillOpening()) return
  const lastSeq = Number(payload.generationCanvasLastSeq) || 0
  seedCanvasEventLastSeq(lastSeq, projectId)
  const api = getDesktopBridge()?.events
  if (api && projectId && payload.generationCanvasLastSeq != null && lastSeq > 0) {
    try {
      const { events } = await api.read(projectId, lastSeq)
      // An old read must never restore into a project/scene opened while IPC was pending.
      if (!stillOpening()) return
      const activeCanvasId = opening.activeCanvasId
      const canvasTail = (events as { type?: string; payload?: Record<string, unknown>; seq?: number; canvasId?: string }[])
        .filter((event) => typeof event?.type === 'string' && event.type.startsWith('canvas.') && event.payload) as
          { type: string; payload: Record<string, unknown>; seq?: number; canvasId?: string }[]
      const activeTail = canvasTail.filter((event) => !event.canvasId || event.canvasId === activeCanvasId)
      if (activeTail.length) {
        useGenerationCanvasStore.getState().applyEventTail(activeTail)
      }
      // The cursor covers the whole project: retain inactive scenes' recovered edits too.
      const canvases = opening.canvases.map((entry) => {
        if (entry.id === activeCanvasId) return entry
        const tail = canvasTail.filter((event) => event.canvasId === entry.id)
        if (!tail.length) return entry
        const projection = tail.reduce((snapshot, event) => ({ ...snapshot, ...applyCanvasEvent(snapshot, event) }), entry.snapshot)
        return { ...entry, snapshot: { ...entry.snapshot, ...projection } }
      })
      useProjectCanvasStore.setState({ canvases })
      seedCanvasEventLastSeq(Math.max(lastSeq, ...(events as { seq?: number }[]).map((event) => Number(event.seq) || 0)), projectId)
    } catch {
      /* 旁路:读尾巴失败退回纯快照,不影响打开项目 */
    }
  }
  if (useProjectCanvasStore.getState().projectId !== projectId
    || useProjectCanvasStore.getState().activeCanvasId !== opening.activeCanvasId) return
  const post = useGenerationCanvasStore.getState()
  emitCanvasGesture([
    { type: 'canvas.snapshot.restored', payload: { snapshot: { nodes: post.nodes, edges: post.edges, groups: post.groups } } },
  ], { source: 'runtime', projectId })
}

export type WorkbenchProjectSaveFn = (
  projectId: string,
  payload: WorkbenchProjectPayload,
  projectName: string,
) => Promise<WorkbenchProjectRecordV1>

export async function saveCurrentWorkbenchProject(
  projectId: string,
  projectName: string,
  saveProject: WorkbenchProjectSaveFn,
): Promise<WorkbenchProjectRecordV1> {
  return saveProject(projectId, readCurrentWorkbenchProjectPayload(), projectName)
}

type ActiveWorkbenchProjectSaveTarget = {
  beforeImmediateSave?: () => Promise<void>
  projectId: string
  projectName: string
  canPersist: () => boolean
  saveProject: WorkbenchProjectSaveFn
  onSaved: (record: WorkbenchProjectRecordV1) => void
}

let activeWorkbenchProjectSaveTarget: ActiveWorkbenchProjectSaveTarget | null = null

export function setActiveWorkbenchProjectSaveTarget(target: ActiveWorkbenchProjectSaveTarget | null): void {
  activeWorkbenchProjectSaveTarget = target
  // 能力核 A/B 守卫：把「当前窗口打开的项目」上报主进程——外部 CLI/MCP 据此拒绝直写正在编辑的工程
  // （防内存 store 防抖回盘覆盖外部改动）。可选口（老 preload 无 capability 即 no-op）。
  getDesktopBridge()?.capability?.setActiveProject(target?.projectId ?? '')
}

export function clearActiveWorkbenchProjectSaveTarget(projectId?: string): void {
  if (projectId && activeWorkbenchProjectSaveTarget?.projectId !== projectId) return
  activeWorkbenchProjectSaveTarget = null
}

/**
 * 当前活动 workbench 项目 id。
 *
 * 自动保存绑定在项目刚打开、组件重挂载时会短暂为空；画布的同步活动项目状态仍然有效。
 * 读取方（抽帧、生成落地等）必须用后者兜底，不能把绑定窗口误报成“项目未保存”。
 */
export function getActiveWorkbenchProjectId(): string | null {
  const saveTargetProjectId = activeWorkbenchProjectSaveTarget?.projectId?.trim() || ''
  if (saveTargetProjectId) return saveTargetProjectId
  return getDesktopActiveProjectId().trim() || null
}

/** Automatic delivery must wait for the real save binding, never the active-ID fallback. */
export function isWorkbenchProjectPersistenceReady(projectId: string): boolean {
  const target = activeWorkbenchProjectSaveTarget
  return Boolean(projectId && target?.projectId === projectId && target.canPersist())
}

export async function persistActiveWorkbenchProjectNow(): Promise<WorkbenchProjectRecordV1 | null> {
  const target = activeWorkbenchProjectSaveTarget
  if (!target || !target.canPersist()) return null
  await target.beforeImmediateSave?.()
  if (activeWorkbenchProjectSaveTarget !== target || !target.canPersist()) return null
  const saved = await saveCurrentWorkbenchProject(target.projectId, target.projectName, target.saveProject)
  target.onSaved(saved)
  return saved
}

export type WorkbenchProjectPersistenceOptions = {
  saveProjectSync?: (projectId: string, payload: WorkbenchProjectPayload, name: string) => WorkbenchProjectRecordV1
  projectId: string
  projectName: string
  savedAt?: number
  isHydrating: () => boolean
  canPersist: () => boolean
  saveProject: WorkbenchProjectSaveFn
  onSaved: (record: WorkbenchProjectRecordV1) => void
  onSaveError?: (error: unknown) => void
}

type QueuedWorkbenchProjectSave = {
  projectId: string
  projectName: string
  payload: WorkbenchProjectPayload
}

const PROJECT_SAVE_DEBOUNCE_MS = 700

function createProjectSaveQueue(input: {
  saveProject: WorkbenchProjectSaveFn
  onSaved: (record: WorkbenchProjectRecordV1) => void
  onSaveError?: (error: unknown) => void
  isActive: () => boolean
}) {
  let running = false
  let pending: QueuedWorkbenchProjectSave | null = null
  const idleWaiters: Array<() => void> = []
  const notifyIdle = () => {
    if (!running && !pending) idleWaiters.splice(0).forEach((resolve) => resolve())
  }

  const drain = async (): Promise<void> => {
    if (running) return
    running = true
    try {
      while (pending && input.isActive()) {
        const next = pending
        pending = null
        try {
          const saved = await input.saveProject(next.projectId, next.payload, next.projectName)
          if (input.isActive()) input.onSaved(saved)
        } catch (error: unknown) {
          if (input.isActive()) input.onSaveError?.(error)
        }
      }
    } finally {
      running = false
      if (pending && input.isActive()) void drain()
      notifyIdle()
    }
  }

  return {
    cancelPending(): void { pending = null; notifyIdle() },
    hasPending(): boolean { return pending !== null },
    whenIdle(): Promise<void> {
      if (!running && !pending) return Promise.resolve()
      return new Promise((resolve) => idleWaiters.push(resolve))
    },
    enqueue(save: QueuedWorkbenchProjectSave): void {
      pending = save
      void drain()
    },
  }
}

export function subscribeWorkbenchProjectPersistence(options: WorkbenchProjectPersistenceOptions): () => void {
  let disposed = false
  let saveScheduled = false
  let unloadFlushed = false
  let saveTimer: ReturnType<typeof setTimeout> | null = null
  const status = createProjectSaveStatusTracker(options.projectId, options.savedAt)
  // Capture the revision with the snapshot, not when a queued write eventually starts.
  const snapshotRevisions = new WeakMap<WorkbenchProjectPayload, number>()
  const capturePayload = () => {
    const payload = readCurrentWorkbenchProjectPayload()
    snapshotRevisions.set(payload, status.revision())
    return payload
  }
  const saveWithStatus: WorkbenchProjectSaveFn = async (projectId, payload, projectName) => {
    const receipt = status.begin(snapshotRevisions.get(payload) ?? status.revision())
    try {
      const saved = await options.saveProject(projectId, payload, projectName)
      receipt.saved(saved.savedAt ?? Date.now())
      return saved
    } catch (error) {
      receipt.failed(error)
      throw error
    }
  }
  const saveQueue = createProjectSaveQueue({
    saveProject: saveWithStatus,
    onSaved: options.onSaved,
    onSaveError: options.onSaveError,
    isActive: () => !disposed,
  })
  const flushSave = async () => {
    if (saveTimer) {
      clearTimeout(saveTimer)
      saveTimer = null
    }
    // A previous drag's debounce may expire while the next node is being dragged.
    // Defer snapshot construction too, not just the eventual disk write.
    if (!disposed && canvasInteractionBusy()) {
      saveTimer = setTimeout(() => { void flushSave() }, 200)
      return
    }
    saveScheduled = false
    if (disposed || options.isHydrating() || !options.canPersist()) return
    saveQueue.enqueue({
      projectId: options.projectId,
      projectName: options.projectName,
      payload: capturePayload(),
    })
  }
  const flushPendingSave = () => {
    if (!saveScheduled || disposed) return
    void flushSave()
  }
  // Unload cannot await promises. Preserve the synchronous final-save escape hatch;
  // normal editing, explicit reload and window close use the asynchronous path.
  const flushBeforeUnload = (event: Event) => {
    if (unloadFlushed || disposed || options.isHydrating() || !options.canPersist()) return
    if (!options.saveProjectSync) { flushPendingSave(); return }
    if (saveTimer) clearTimeout(saveTimer)
    saveTimer = null
    saveScheduled = false
    saveQueue.cancelPending()
    const receipt = status.begin(status.revision())
    try {
      const saved = options.saveProjectSync(options.projectId, readCurrentWorkbenchProjectPayload(), options.projectName)
      receipt.saved(saved.savedAt ?? Date.now())
      options.onSaved(saved)
      unloadFlushed = true
    } catch (error) {
      receipt.failed(error)
      event.preventDefault()
      if (event.type === 'beforeunload') (event as BeforeUnloadEvent).returnValue = ''
      options.onSaveError?.(error)
    }
  }
  const saveIfReady = () => {
    unloadFlushed = false
    if (options.isHydrating() || !options.canPersist()) return
    status.changed()
    saveScheduled = true
    if (saveTimer) clearTimeout(saveTimer)
    saveTimer = setTimeout(() => { void flushSave() }, PROJECT_SAVE_DEBOUNCE_MS)
  }
  const unsubscribeWorkbench = useWorkbenchStore.subscribe((state) => state.persistRevision, saveIfReady)
  const unsubscribeGeneration = useGenerationCanvasStore.subscribe((state) => state.persistRevision, saveIfReady)
  // Rich-text edits/drag previews may defer their persistRevision until blur/release.
  // Show those changes as pending without changing the existing save cadence.
  const unsubscribeDrafts = useGenerationCanvasStore.subscribe((state, previous) => {
    if (state.nodes === previous.nodes) return
    if (state.transientProgressRevision !== previous.transientProgressRevision && state.persistRevision === previous.persistRevision) return
    if (!options.isHydrating() && options.canPersist()) status.changed()
  })
  const unsubscribePromptArchive = useDirectorPromptArchiveStore.subscribe(saveIfReady)
  window.addEventListener('pagehide', flushBeforeUnload)
  window.addEventListener('beforeunload', flushBeforeUnload)
  setActiveWorkbenchProjectSaveTarget({
    projectId: options.projectId,
    projectName: options.projectName,
    canPersist: () => !options.isHydrating() && options.canPersist(),
    saveProject: saveWithStatus,
    onSaved: options.onSaved,
    beforeImmediateSave: async () => {
      if (saveTimer) clearTimeout(saveTimer)
      saveTimer = null
      saveScheduled = false
      saveQueue.cancelPending()
      await saveQueue.whenIdle()
      if (saveTimer) clearTimeout(saveTimer)
      saveTimer = null
      saveScheduled = false
      saveQueue.cancelPending()
    },
  })
  return () => {
    // Cancel the debounce timer so it doesn't fire after disposal
    if (saveTimer) {
      clearTimeout(saveTimer)
      saveTimer = null
    }
    window.removeEventListener('pagehide', flushBeforeUnload)
    window.removeEventListener('beforeunload', flushBeforeUnload)
    unsubscribeWorkbench()
    unsubscribeGeneration()
    unsubscribeDrafts()
    unsubscribePromptArchive()
    clearActiveWorkbenchProjectSaveTarget(options.projectId)
    const hadQueuedSave = saveQueue.hasPending()
    saveQueue.cancelPending()
    // CRITICAL: Flush any pending save BEFORE marking disposed.
    // We bypass the async save queue (whose drain loop short-circuits on
    // `!isActive` i.e. `disposed`) and call saveProject directly. This is
    // essential to prevent data loss when the subscription is torn down by
    // a Vite hot-reload, a project rename, or a component unmount while
    // there are debounced changes still pending.
    if ((saveScheduled || hadQueuedSave) && useProjectCanvasStore.getState().projectId === options.projectId) {
      saveScheduled = false
      const payload = capturePayload()
      const finalProjectId = options.projectId
      const finalProjectName = options.projectName
      void saveWithStatus(finalProjectId, payload, finalProjectName)
        .then((record) => { options.onSaved(record) })
        .catch((error: unknown) => { options.onSaveError?.(error) })
    }
    disposed = true
  }
}
