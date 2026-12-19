import React from 'react'
import { registerSceneRename } from './capability/liveCanvasScenes'
import { DramaConversationEntry } from './dramaAssets/DramaConversationEntry'
import { CANVAS_EDITION } from '../canvasEdition'
import { useTranslation } from 'react-i18next'
import { useLocation, useNavigate } from 'react-router-dom'
import { ConfirmDialogHost, confirmDialog } from '../design'
import GenerationCanvasEntry from './generationCanvas/loading/GenerationCanvasEntry'
import { beginCanvasProjectOpening, useCanvasOpeningStore } from './generationCanvas/loading/canvasOpeningStore'
import WorkbenchShell from './WorkbenchShell'
import ProjectLibraryPage from './library/ProjectLibraryPage'
import { NewProjectDialog } from './library/NewProjectDialog'
import {
  deleteProjectCanvas,
  renameProjectCanvas,
  rewriteSceneAssetUrls,
  switchProjectCanvas,
  useProjectCanvasStore,
} from './project/projectCanvasStore'
import { persistActiveWorkbenchProjectNow } from './project/workbenchProjectSession'
import { beginProjectRename } from './project/projectRenameState'
import type { ProjectGenerationCanvasEntry } from './project/projectRecordSchema'
import { SettingsDialog, type SettingsTab } from './settings/SettingsDialog'
import { InterfaceScalePicker } from './settings/InterfaceScalePicker'
import {
  createLocalProject,
  deleteLocalProject,
  readLocalProjectAsync,
  renameLocalProject,
  saveLocalProjectRecordAsync,
  useLocalProjects,
  type LocalProjectSummary,
} from './library/localProjectStore'
import type { WorkbenchProjectPersistenceService } from './project/projectPersistenceService'
import { useWorkspaceEvents } from './useWorkspaceEvents'
import { useWorkbenchStore, type WorkspaceMode } from './workbenchStore'
import { swapGenerationAiProject } from './generationCanvas/store/generationAiConversation'
import { useGenerationCanvasStore } from './generationCanvas/store/generationCanvasStore'
import {
  flushConversationsNow,
  initConversationPersistence,
  loadProjectConversations,
} from './ai/conversationPersistence'
import { initReviewEventBridge } from './generationCanvas/reviewEventBridge'
import { initComfyuiProgressBridge } from './generationCanvas/comfyuiProgressBridge'
import { initManagedMediaSync } from './generationCanvas/managedMediaSync'
import { initResultUrlRelocalizeBridge } from './generationCanvas/resultUrlRelocalizeBridge'
import { setCanvasEventProjectIdProvider } from './generationCanvas/events/canvasEventEmitter'
import { registerCapabilityApplyHandler } from './capability/capabilityApplyHandler'
import { useBlockingCanvasDelivery } from './dramaAssets/useBlockingCanvasDelivery'
import { startShotReferenceSync } from './generationCanvas/shotReferenceSync'
import { useFollowDramaCardReferences } from './generationCanvas/followDramaCardReferences'
import { subscribeDesktopGenerationActivity } from './generationCanvas/store/liveNodeRuns'
import { cn } from '../utils/cn'
import { toast, useToastStore } from '../ui/toast'
import { setDesktopActiveProjectId } from '../desktop/activeProject'
import { beginCreationProjectSwitch } from './creation/creationBackgroundTurn'
import { cancelRemovedProjectCanvasTurns } from './generationCanvas/agent/canvasAssistantTurn'
import { getDesktopBridge } from '../desktop/bridge'
import { useHasTextModel } from './library/useHasTextModel'
import { buildStudioUrl } from '../utils/appRoutes'
import { openWorkspaceFromLibrary } from './library/openWorkspaceFlow'
import { lazyWithChunkBoundary } from '../ui/chunkBoundary'
import { releaseWorkbenchProjectRuntimeState } from './project/releaseWorkbenchProjectSession'
import { runAssetSurfaceMigrations } from './assets/assetSurfaceMigration'
import { useDirectorPromptCanvasDelivery } from './creation/useDirectorPromptCanvasDelivery'
import { useProductionDesignCanvasDelivery } from './creation/useProductionDesignCanvasDelivery'

type AppView = 'library' | 'studio'

// 项目创建规格：所有创建入口拼装项目的单一真相源（P1）。
// 各入口各自决定 workspaceMode / seedKey / 创建+刷新+hydrate 的编排时约定不统一——
// 「落地视图不确定」「新建空白被当 legacy 迁移删默认节点」根子都在分头拼装。
type ProjectCreationSpec = {
  /** 落地视图：必填，每个入口显式声明，杜绝继承上一个项目残留 mode（审计 A11）。*/
  workspaceMode: WorkspaceMode
  name?: string
  parentPath?: string
  leaveLibrary?: () => void
  templateId?: string
  /** 播种身份（如 example:xxx）；带 seedKey 的项目永不被空壳 GC 回收。*/
  seedKey?: string
}
type ProjectPersistenceModule = typeof import('./project/projectPersistenceService')

// 懒加载点位全部走容错域（审计 A5）：chunk 失败只降级该区域，不再拖死整个 app。
const HandbookPanel = lazyWithChunkBoundary('上手手册', () =>
  import('./onboarding/HandbookPanel').then((module) => ({
    default: module.HandbookPanel,
  })),
)
const CanvasAssistantEntry = lazyWithChunkBoundary(
  'AI 助手入口',
  () => import('./generationCanvas/components/CanvasAssistantEntry'),
)
function readProjectIdFromSearch(search: string): string | null {
  try {
    const value = new URLSearchParams(search).get('projectId')
    return value && value.trim() ? value.trim() : null
  } catch {
    return null
  }
}

export default function OxlycStudioApp(): JSX.Element {
  const { t } = useTranslation()
  const navigate = useNavigate()
  const location = useLocation()
  const [view, setView] = React.useState<AppView>('library')
  const projectReading = useCanvasOpeningStore(state => state.reading)
  const openingProjectId = useCanvasOpeningStore(state => state.projectId)
  const hydratedProjectId = useProjectCanvasStore(state => state.projectId)
  const { projects, refreshProjects } = useLocalProjects(view === 'studio')
  const [activeProject, setActiveProject] = React.useState<LocalProjectSummary | null>(null)
  const activeProjectCanvases = useProjectCanvasStore((state) => state.canvases)
  const generationAiCollapsed = useGenerationCanvasStore((state) => state.generationAiCollapsed)
  const [settingsOpened, setSettingsOpened] = React.useState(false)
  const [newProjectSpec, setNewProjectSpec] = React.useState<ProjectCreationSpec | null>(null)
  const [settingsTab, setSettingsTab] = React.useState<SettingsTab>('file')
  const [handbookOpened, setHandbookOpened] = React.useState(false)
  const { hasTextModel, refresh: refreshModelStatus } = useHasTextModel()
  // 设置关闭后重查（用户可能刚在「AI 与模型」里接完模型）。
  React.useEffect(() => {
    if (!settingsOpened) refreshModelStatus()
  }, [settingsOpened, refreshModelStatus])
  const hydratingProjectRef = React.useRef(false)
  const activeProjectIdRef = React.useRef<string | null>(null)
  const initialHydrationAttemptedRef = React.useRef(false)
  const projectPersistenceModuleRef = React.useRef<ProjectPersistenceModule | null>(null)
  const projectPersistenceServiceRef = React.useRef<WorkbenchProjectPersistenceService | null>(null)
  const projectPersistenceUnbindRef = React.useRef<(() => void) | null>(null)
  const hardReloadingRef = React.useRef(false)
  const pendingCloseRequestRef = React.useRef<string | null>(null)
  const saveFailureNoticeProjectRef = React.useRef<string | null>(null)
  const routeProjectId = React.useMemo(() => readProjectIdFromSearch(location.search), [location.search])
  const activeProjectForPersistence = React.useRef(activeProject)
  activeProjectForPersistence.current = activeProject
  const persistenceProjectId = activeProject?.id
  React.useEffect(() => {
    saveFailureNoticeProjectRef.current = null
    return () => { if (activeProject?.id) useToastStore.getState().remove(`project-save-failed:${activeProject.id}`) }
  }, [activeProject?.id])
  useDirectorPromptCanvasDelivery(view === 'studio' ? activeProject?.id ?? '' : '')
  useFollowDramaCardReferences(view === 'studio' ? activeProject?.id ?? '' : '')
  useProductionDesignCanvasDelivery(view === 'studio' ? activeProject?.id ?? '' : '')
  useBlockingCanvasDelivery(view === 'studio' ? activeProject?.id ?? '' : '')
  React.useEffect(() => {
    const api = getDesktopBridge()?.sceneBlocking
    if (view === 'studio' && activeProject?.id && api) return startShotReferenceSync(activeProject.id, api)
  }, [view, activeProject?.id])

  React.useEffect(() => {
    const windowBridge = getDesktopBridge()?.window
    if (!windowBridge?.onCloseRequest) return undefined
    return windowBridge.onCloseRequest((payload) => {
      const requestId = typeof payload?.requestId === 'string' ? payload.requestId.trim() : ''
      if (!requestId) return
      if (pendingCloseRequestRef.current) {
        windowBridge.cancelClose?.(requestId)
        return
      }
      pendingCloseRequestRef.current = requestId
      void confirmDialog({
        title: t('studio.closeTitle'),
        message: payload.hasDramaDraft ? t('studio.closeDuringBreakdown') : t('studio.closeMessage'),
        confirmLabel: t('common.close'),
        cancelLabel: t('common.cancel'),
        tone: 'info',
      })
        .then(async (confirmed) => {
          const latestWindowBridge = getDesktopBridge()?.window
          if (confirmed) {
            await persistActiveWorkbenchProjectNow()
            latestWindowBridge?.confirmClose?.(requestId)
          }
          else latestWindowBridge?.cancelClose?.(requestId)
        })
        .catch((error: unknown) => {
          console.error('[project] save before close failed', error)
          getDesktopBridge()?.window?.cancelClose?.(requestId)
          toast(t('studio.projectSaveFailed'), 'error')
        })
        .finally(() => {
          if (pendingCloseRequestRef.current === requestId) pendingCloseRequestRef.current = null
        })
    })
  }, [t])

  // 素材面收敛一次性迁移（幂等）：旧素材盒 localStorage 提示词卡并入主提示词库。
  React.useEffect(() => {
    runAssetSurfaceMigrations()
  }, [])

  React.useEffect(() => {
    const handleOpenHandbook = () => setHandbookOpened(true)
    window.addEventListener('oxlyc-open-handbook', handleOpenHandbook)
    return () => window.removeEventListener('oxlyc-open-handbook', handleOpenHandbook)
  }, [])

  const ensureProjectPersistenceService = React.useCallback(async () => {
    let module = projectPersistenceModuleRef.current
    if (!module) {
      module = await import('./project/projectPersistenceService')
      projectPersistenceModuleRef.current = module
    }
    let service = projectPersistenceServiceRef.current
    if (!service) {
      service = module.createWorkbenchProjectPersistenceService({
        setActiveProject,
        setView,
        onSaveError: (error) => {
          console.error('project save error', error)
          toast(t('studio.projectSaveFailed'), 'error')
        },
      })
      projectPersistenceServiceRef.current = service
    }
    return { module, service }
  }, [t])

  React.useEffect(() => {
    setDesktopActiveProjectId(activeProject?.id)
  }, [activeProject?.id])

  // S1b-3:对话消息变化 → 防抖落盘(projectId 在冲刷时刻取,防切换期错绑)。
  React.useEffect(() => initConversationPersistence(() => activeProjectIdRef.current ?? null), [])
  // S4-2b:技术自检广播 → 节点 meta(⚠ 投影数据源)。
  React.useEffect(() => initReviewEventBridge(), [])
  // P 轨:本地 ComfyUI ws 进度/活预览 → 节点遮罩(comfyui-* phase + 瞬态预览 store)。
  React.useEffect(() => initComfyuiProgressBridge(), [])
  // 生成结果补救本地化:http(s) 结果趁链接活着落盘为 oxlyc-local(治「视频第二天加载不出来」存量)。
  React.useEffect(() => initResultUrlRelocalizeBridge(), [])
  React.useEffect(() => initManagedMediaSync(), [])
  // Hydration updates canvas ownership before the route/UI finishes switching.
  React.useEffect(() => setCanvasEventProjectIdProvider(() => useProjectCanvasStore.getState().projectId || null), [])
  // 能力核 A 模式实时桥：接主进程转发来的外部 MCP 画布读写与生成协议。
  React.useEffect(() => registerCapabilityApplyHandler(), [])
  React.useEffect(subscribeDesktopGenerationActivity, [])

  React.useEffect(() => {
    const handleHardReloadShortcut = (event: KeyboardEvent) => {
      const key = event.key.toLowerCase()
      const isReloadShortcut = key === 'f5' || ((event.ctrlKey || event.metaKey) && key === 'r')
      if (!isReloadShortcut) return
      const desktop = getDesktopBridge()
      if (!desktop?.app?.hardReloadWindow) return
      event.preventDefault()
      event.stopPropagation()
      if (hardReloadingRef.current) return
      hardReloadingRef.current = true
      const projectId = activeProjectIdRef.current
      flushConversationsNow(projectId)
      void import('./project/workbenchProjectSession')
        .then(({ persistActiveWorkbenchProjectNow }) => persistActiveWorkbenchProjectNow())
        .catch((error: unknown) => {
          console.error('hard reload save error', error)
        })
        .finally(() => {
          desktop.app?.hardReloadWindow?.()
        })
    }
    window.addEventListener('keydown', handleHardReloadShortcut, { capture: true })
    return () => window.removeEventListener('keydown', handleHardReloadShortcut, { capture: true })
  }, [])

  const hydrateProject = React.useCallback(
    async (projectId: string, options: { replaceUrl?: boolean } = {}) => {
      // Save the outgoing stores before hydration replaces them with the incoming project.
      // Subscription cleanup runs later and must never serialize the incoming stores as the old project.
      if (activeProjectIdRef.current) {
        try {
          await persistActiveWorkbenchProjectNow()
        } catch (error: unknown) {
          console.error('project switch save error', error)
          toast(t('studio.projectSaveFailed'), 'error')
          return false
        }
      }
      const finishOpening = beginCanvasProjectOpening(projectId)
      hydratingProjectRef.current = true
      const endCreationProjectSwitch = beginCreationProjectSwitch()
      try {
        const { module, service } = await ensureProjectPersistenceService()
        let hydrateError: unknown = null
        let hydrated = await service.hydrateProject(projectId).catch((error: unknown) => {
          hydrateError = error
          return null
        })
        if (!hydrated) {
          const projectBridge = getDesktopBridge()?.projects
          const diagnostic = projectBridge?.diagnose
            ? await projectBridge.diagnose(projectId).catch(() => null)
            : null
          if (diagnostic?.recoverable && projectBridge?.recover) {
            const confirmed = await confirmDialog({
              title: t('studio.projectRecoveryTitle'),
              message: t('studio.projectRecoveryMessage'),
              confirmLabel: t('studio.projectRecoveryConfirm'),
              cancelLabel: t('common.cancel'),
              tone: 'info',
            })
            if (confirmed) {
              await projectBridge.recover(projectId)
              hydrated = await service.hydrateProject(projectId)
              if (hydrated) toast(t('studio.projectRecoveryComplete'), 'success')
            }
          } else if (diagnostic?.status === 'missing-folder') {
            toast(t('studio.projectFolderMissing'), 'error')
          } else if (diagnostic?.rootPath) {
            const reveal = await confirmDialog({
              title: t('studio.projectRepairTitle'),
              message: t('studio.projectRepairMessage', { path: diagnostic.rootPath }),
              confirmLabel: t('studio.openProjectFolder'),
              cancelLabel: t('common.cancel'),
              tone: 'info',
            })
            if (reveal) await getDesktopBridge()?.workspace?.revealProjectFolder({ projectId })
          } else {
            toast(t('studio.projectNotFound'), 'error')
          }
        }
        if (!hydrated) {
          if (hydrateError) console.error('project hydrate failed', hydrateError)
          refreshProjects()
          return false
        }
        // S1 治串台:切项目时交换两个 AI 面板的对话桶(存旧载新),气泡不再跨项目漂移。
        const prevProjectId = activeProjectIdRef.current ?? null
        if (prevProjectId !== hydrated.id) {
          // 先冲刷旧项目的落盘(取消挂起防抖,防把新项目内容写进旧文件)。
          flushConversationsNow(prevProjectId)
          useWorkbenchStore.getState().swapCreationAiProject(prevProjectId, hydrated.id)
          swapGenerationAiProject(prevProjectId, hydrated.id)
        }
        activeProjectIdRef.current = hydrated.id
        if (prevProjectId !== hydrated.id) void loadProjectConversations(hydrated.id)
        // 同步喂全局（不等 effect 滞后一拍）：切项目瞬间拖图上传时 resolveProjectId 取的就是新项目，
        // 不再误写进旧项目目录 / 编错 projectId 致渲染 404（C2 修，对齐 activeProjectIdRef 同步口径）。
        setDesktopActiveProjectId(hydrated.id)
        setActiveProject(hydrated)
        setView('studio')
        const migrationDiag = module.consumeCategoryMigrationDiagnostic()
        if (migrationDiag && (migrationDiag.migratedNodes > 0 || migrationDiag.categoriesSeeded)) {
          toast(t('studio.migrationComplete', { count: migrationDiag.migratedNodes }), 'success')
        }
        navigate(buildStudioUrl(hydrated.id), {
          replace: options.replaceUrl ?? false,
        })
      } finally {
        hydratingProjectRef.current = false
        endCreationProjectSwitch()
        finishOpening()
      }
      return true
    },
    [ensureProjectPersistenceService, navigate, refreshProjects, t],
  )

  const openProject = React.useCallback(
    (projectId: string) => {
      // 常规打开默认落「生成」画布。显式设，避免继承上一个示例残留的 creation
      // （WorkbenchShell 挂载在 URL 无 step 时会沿用 store 当前模式）。
      useWorkbenchStore.getState().setWorkspaceMode('generation')
      void hydrateProject(projectId)
    },
    [hydrateProject],
  )

  const openProjectCanvas = React.useCallback(async (projectId: string, canvasId: string) => {
    useWorkbenchStore.getState().setWorkspaceMode('generation')
    if (activeProjectIdRef.current !== projectId) {
      const opened = await hydrateProject(projectId)
      if (!opened) return
    }
    switchProjectCanvas(canvasId)
  }, [hydrateProject])

  const readRecordCanvases = React.useCallback((record: Awaited<ReturnType<typeof readLocalProjectAsync>>): ProjectGenerationCanvasEntry[] => {
    if (!record) return []
    if (record.payload.generationCanvases?.length) return record.payload.generationCanvases
    const now = record.updatedAt || Date.now()
    return [{ id: 'canvas-1-1', name: '1-1', createdAt: now, updatedAt: now, snapshot: record.payload.generationCanvas }]
  }, [])

  const renameProjectScene = React.useCallback(async (
    projectId: string,
    canvasId: string,
    oldName: string,
    requestedName: string,
  ): Promise<string | null> => {
    const bridge = getDesktopBridge()?.workspace
    if (!bridge?.renameSceneFolder) return null
    let rollbackFolder: { current: string; previous: string } | null = null
    let activeStateRenamed = false
    try {
      const record = activeProjectIdRef.current === projectId ? null : await readLocalProjectAsync(projectId)
      const canvases = record ? readRecordCanvases(record) : useProjectCanvasStore.getState().canvases
      if (canvases.some((canvas) => canvas.id !== canvasId && canvas.name === requestedName.trim())) {
        toast(t('library.sceneNameExists'), 'error')
        return null
      }
      const folder = await bridge.renameSceneFolder({ projectId, oldName, newName: requestedName })
      rollbackFolder = { current: folder.name, previous: folder.oldName }
      if (activeProjectIdRef.current === projectId) {
        if (!renameProjectCanvas(canvasId, folder.name)) {
          await bridge.renameSceneFolder({ projectId, oldName: folder.name, newName: folder.oldName }).catch(() => {})
          return null
        }
        activeStateRenamed = true
        await persistActiveWorkbenchProjectNow()
      } else if (record) {
        const nextCanvases = canvases.map((canvas) => ({
          ...canvas,
          ...(canvas.id === canvasId ? { name: folder.name, updatedAt: Date.now() } : {}),
          snapshot: rewriteSceneAssetUrls(canvas.snapshot, projectId, folder.oldName, folder.name),
        }))
        const activeId = record.payload.activeGenerationCanvasId || nextCanvases[0]?.id
        const activeCanvas = nextCanvases.find((canvas) => canvas.id === activeId) || nextCanvases[0]
        await saveLocalProjectRecordAsync({
          ...record,
          payload: {
            ...record.payload,
            generationCanvases: nextCanvases,
            activeGenerationCanvasId: activeCanvas?.id,
            generationCanvas: activeCanvas?.snapshot || record.payload.generationCanvas,
          },
        })
        refreshProjects()
      }
      return folder.name
    } catch {
      if (rollbackFolder && !activeStateRenamed) {
        await bridge.renameSceneFolder({
          projectId,
          oldName: rollbackFolder.current,
          newName: rollbackFolder.previous,
        }).catch(() => {})
      }
      toast(t('library.sceneRenameFailed'), 'error')
      return null
    }
  }, [readRecordCanvases, refreshProjects, t])

  React.useLayoutEffect(() => registerSceneRename(renameProjectScene), [renameProjectScene])

  const deleteProjectScene = React.useCallback(async (
    projectId: string,
    canvasId: string,
    name: string,
  ): Promise<boolean> => {
    const bridge = getDesktopBridge()?.workspace
    if (!bridge?.deleteSceneFolder) return false
    try {
      if (activeProjectIdRef.current === projectId) {
        if (!deleteProjectCanvas(canvasId)) return false
        await persistActiveWorkbenchProjectNow()
      } else {
        const record = await readLocalProjectAsync(projectId)
        if (!record) return false
        const canvases = readRecordCanvases(record)
        if (canvases.length <= 1) return false
        const nextCanvases = canvases.filter((canvas) => canvas.id !== canvasId)
        const activeCanvas = nextCanvases.find((canvas) => canvas.id === record.payload.activeGenerationCanvasId) || nextCanvases[0]
        await saveLocalProjectRecordAsync({
          ...record,
          payload: {
            ...record.payload,
            generationCanvases: nextCanvases,
            activeGenerationCanvasId: activeCanvas.id,
            generationCanvas: activeCanvas.snapshot,
          },
        })
        refreshProjects()
      }
      await bridge.deleteSceneFolder({ projectId, name })
      return true
    } catch {
      toast(t('library.sceneDeleteFailed'), 'error')
      return false
    }
  }, [readRecordCanvases, refreshProjects, t])

  const revealProjectSceneFolder = React.useCallback(async (projectId: string, name: string): Promise<void> => {
    try {
      await getDesktopBridge()?.workspace.revealSceneFolder?.({ projectId, name })
    } catch {
      toast(t('library.sceneFolderOpenFailed'), 'error')
    }
  }, [t])

  const openWorkspaceFolder = React.useCallback(async () => {
    await openWorkspaceFromLibrary({
      bridge: getDesktopBridge(),
      hydrateProject,
      refreshProjects,
      confirmInitialize: async (rootPath) =>
        confirmDialog({
          title: t('studio.initializeTitle'),
          message: t('studio.initializeMessage', { path: rootPath }),
          confirmLabel: t('common.initialize'),
        }),
      showMessage: (message, tone) => toast(message, tone || 'error'),
    })
  }, [hydrateProject, refreshProjects, t])

  const beforeProjectExport = async (projectId: string) => {
    if (activeProjectIdRef.current !== projectId) return
    const saved = await persistActiveWorkbenchProjectNow()
    if (saved?.id !== projectId) throw new Error(t('studio.projectSaveFailed'))
  }

  const openArchivedProject = (projectId: string) => {
    refreshProjects()
    openProject(projectId)
  }

  const revealProjectFolder = React.useCallback((projectId: string) => {
    const bridge = getDesktopBridge()
    if (!bridge?.workspace?.revealProjectFolder) {
      toast(t('studio.folderUnsupported'), 'error')
      return
    }
    void bridge.workspace.revealProjectFolder({ projectId }).catch((error: unknown) => {
      const message = error instanceof Error && error.message ? error.message : t('studio.openFolderFailed')
      toast(message, 'error')
    })
  }, [t])

  // 创建并打开项目的单一编排点（收口创建入口的重复拼装，P1）：
  // 落地视图 → 建项目 → 刷新库 → hydrate，按 spec 统一走一遍。落地视图是 spec 必填字段，
  // 由调用方显式声明（审计 A11）；seedKey 决定是否参与空壳 GC（带 seedKey 永不回收）。
  // 创建成功后再退出项目库。取消或写入失败时保留当前视图。
  const createAndOpenProject = React.useCallback(
    (spec: ProjectCreationSpec) => {
      const project = createLocalProject(spec.name, spec.templateId, { seedKey: spec.seedKey, parentPath: spec.parentPath })
      setNewProjectSpec(null)
      spec.leaveLibrary?.()
      useWorkbenchStore.getState().setWorkspaceMode(spec.workspaceMode)
      refreshProjects()
      void hydrateProject(project.id).catch(() => toast(t('studio.projectNotFound'), 'error'))
    },
    [hydrateProject, refreshProjects, t],
  )

  const newProject = React.useCallback((leaveLibrary?: () => void) => {
    const spec: ProjectCreationSpec = { workspaceMode: CANVAS_EDITION ? 'generation' : 'creation', leaveLibrary }
    if (getDesktopBridge()?.workspace) {
      setNewProjectSpec(spec)
      return
    }
    try { createAndOpenProject(spec) }
    catch { toast(t('studio.newProjectFailed'), 'error') }
  }, [createAndOpenProject, t])

  // 接完模型（目录变更广播）→ 状态重查，让缺模型状态条/弱入口即时翻面
  // （面板还开着时也更新，不必等用户关面板）。
  React.useEffect(() => {
    const handleCatalogChanged = () => refreshModelStatus()
    window.addEventListener('oxlyc-model-catalog-changed', handleCatalogChanged)
    return () => window.removeEventListener('oxlyc-model-catalog-changed', handleCatalogChanged)
  }, [refreshModelStatus])

  const openSettings = React.useCallback((tab: SettingsTab = 'file') => {
    setSettingsTab(tab)
    setSettingsOpened(true)
  }, [])

  // 画布缺模型提示、技能卡等旧入口仍派发这个事件；统一导向设置内的模型页。
  React.useEffect(() => {
    const handleOpenModelSettings = (event: Event) => {
      const account = event instanceof CustomEvent ? event.detail?.account : undefined
      if (account === 'doubao' || account === 'tapnow' || account === 'updream') openSettings(account)
      else openSettings('models')
    }
    window.addEventListener('oxlyc-open-model-catalog', handleOpenModelSettings)
    return () => window.removeEventListener('oxlyc-open-model-catalog', handleOpenModelSettings)
  }, [openSettings])

  const deleteProject = React.useCallback(
    async (project: LocalProjectSummary) => {
      // 应用内确认框（审计 A7）：原生 window.confirm 脱设计系统、E2E 测不到、
      // Electron/macOS 有焦点丢失史。
      // 所有来源都只移除库记录，原文件夹和素材原地保留。
      const isExternal = project.source === 'folder'
      const confirmed = await confirmDialog({
        title: isExternal ? t('studio.removeProjectTitle') : t('studio.deleteProjectTitle'),
        message: isExternal
          ? t('studio.removeProjectMessage', { name: project.name })
          : t('studio.deleteProjectMessage', { name: project.name }),
        confirmLabel: t('studio.removeProject'),
        danger: true,
      })
      if (!confirmed) return
      try {
        const deleteResult = await deleteLocalProject(project.id)
        cancelRemovedProjectCanvasTurns(project.id)
        if (activeProjectIdRef.current === project.id) {
          activeProjectIdRef.current = null
          setDesktopActiveProjectId(null)
          setActiveProject(null)
          useCanvasOpeningStore.setState({ projectId: '' })
          setView('library')
          navigate(buildStudioUrl(), { replace: true })
        }
        toast(isExternal ? t('studio.projectRemoved') : t('studio.projectDeleted'), 'success')
        if (deleteResult.preservedPath) {
          toast(t('studio.projectGeneratedPreserved', { path: deleteResult.preservedPath }), 'success')
        }
      } catch (error: unknown) {
        const message = error instanceof Error && error.message ? error.message : t('studio.projectDeleteFailed')
        console.error(message)
        toast(message, 'error')
      }
    },
    [navigate, t],
  )

  // 列表页「双击改名」：只改名不动内容；若改的正是当前打开的项目，同步顶栏显示名（activeProject）。
  const renameProject = React.useCallback(async (projectId: string, name: string) => {
    const finish = beginProjectRename(projectId, name)
    let failureMessage: string | undefined
    try {
      const result = await renameLocalProject(projectId, name)
      if (!result) throw new Error(t('studio.projectNotFound'))
      setActiveProject(current => current?.id === projectId && (current.revision ?? 0) <= (result.revision ?? 0)
        ? { ...current, ...result } : current)
    } catch (error) {
      const message = error instanceof Error ? error.message.replace(/^Error invoking remote method '[^']+': (?:Error: )?/, '') : ''
      failureMessage = message || t('studio.renameFailed')
    } finally {
      if (finish() && failureMessage) toast(failureMessage, 'error')
    }
  }, [t])

  React.useEffect(() => {
    if (initialHydrationAttemptedRef.current) return
    initialHydrationAttemptedRef.current = true
    if (!routeProjectId) return
    let cancelled = false
    const finishOpening = beginCanvasProjectOpening(routeProjectId)
    hydratingProjectRef.current = true
    void ensureProjectPersistenceService()
      .then(({ service }) => service.hydrateInitialProject())
      .then((hydrated) => {
        if (cancelled) return
        if (hydrated) {
          const previousProjectId = activeProjectIdRef.current
          if (previousProjectId !== hydrated.id) {
            flushConversationsNow(previousProjectId)
            useWorkbenchStore.getState().swapCreationAiProject(previousProjectId, hydrated.id)
            swapGenerationAiProject(previousProjectId, hydrated.id)
          }
          activeProjectIdRef.current = hydrated.id
          setDesktopActiveProjectId(hydrated.id)
          void loadProjectConversations(hydrated.id)
          setActiveProject(hydrated)
          setView('studio')
          navigate(buildStudioUrl(hydrated.id), { replace: true })
        } else {
          if (routeProjectId) navigate(buildStudioUrl(), { replace: true })
        }
      })
      .catch((error: unknown) => {
        const message = error instanceof Error && error.message ? error.message : t('studio.projectRestoreFailed')
        console.error(message)
      })
      .finally(() => {
        if (!cancelled) hydratingProjectRef.current = false
        finishOpening()
      })
    return () => {
      cancelled = true
      hydratingProjectRef.current = false
      finishOpening()
    }
  // Project-list refreshes are independent of opening the initial project. Cancelling
  // on that refresh leaves the canvas visible without its active-ID/save binding.
  }, [ensureProjectPersistenceService, navigate, routeProjectId, t])

  // Back can return to the library URL while the current canvas and draft
  // remain mounted. Only the fully opened project can restore its own route.
  React.useLayoutEffect(() => {
    const id = activeProjectIdRef.current
    if (!id || view !== 'studio' || projectReading || hydratingProjectRef.current ||
        id !== activeProject?.id || id !== hydratedProjectId) return
    if (!routeProjectId) {
      navigate(buildStudioUrl(id), { replace: true })
      return
    }
    if (routeProjectId !== id) return
    // Older launch links can leave an outer projectId across hash changes.
    // Retire it once the router and the loaded project agree.
    const url = new URL(window.location.href)
    if (url.searchParams.has('projectId')) {
      url.searchParams.delete('projectId')
      window.history.replaceState(window.history.state, '', url)
    }
  }, [activeProject?.id, hydratedProjectId, navigate, projectReading, routeProjectId, view])

  React.useEffect(() => {
    if (!initialHydrationAttemptedRef.current || hydratingProjectRef.current) return
    if (!routeProjectId || routeProjectId === activeProjectIdRef.current) return
    void hydrateProject(routeProjectId, { replaceUrl: true }).then((ok) => {
      if (!ok) navigate(buildStudioUrl(activeProjectIdRef.current), { replace: true })
    })
  }, [hydrateProject, navigate, routeProjectId])

  React.useEffect(() => {
    const activeProject = activeProjectForPersistence.current
    if (!activeProject || activeProject.id !== persistenceProjectId) return
    let disposed = false
    let unbind: (() => void) | undefined
    void ensureProjectPersistenceService().then(({ service }) => {
      if (disposed || activeProjectIdRef.current !== activeProject.id) return
      const rawUnbind = service.bindProjectPersistence({
        project: activeProject,
        isHydrating: () => hydratingProjectRef.current,
        canPersist: () => activeProjectIdRef.current === activeProject.id,
        onSaved: (saved) => {
          if (saveFailureNoticeProjectRef.current === saved.id) {
            saveFailureNoticeProjectRef.current = null
            useToastStore.getState().remove(`project-save-failed:${saved.id}`)
          }
          if (activeProjectIdRef.current === activeProject.id) {
            setActiveProject(current => current && (current.revision ?? 0) > (saved.revision ?? 0)
              ? current : { ...saved, rootPath: saved.rootPath ?? current?.rootPath })
          } else {
            refreshProjects()
          }
        },
        onSaveError: (error) => {
          console.error('project save error', error)
          // One notice per failure streak also covers focus mode, which hides the titlebar.
          if (activeProjectIdRef.current === activeProject.id && saveFailureNoticeProjectRef.current !== activeProject.id) {
            saveFailureNoticeProjectRef.current = activeProject.id
            useToastStore.getState().push({ id: `project-save-failed:${activeProject.id}`, message: t('projectSaveStatus.failureNotice'), type: 'error' })
          }
        },
      })
      let unbound = false
      unbind = () => {
        if (unbound) return
        unbound = true
        rawUnbind()
      }
      projectPersistenceUnbindRef.current = unbind
    })
    return () => {
      disposed = true
      if (unbind && projectPersistenceUnbindRef.current === unbind) {
        projectPersistenceUnbindRef.current = null
      }
      unbind?.()
    }
  }, [persistenceProjectId, ensureProjectPersistenceService, refreshProjects, t])

  useWorkspaceEvents(view === 'studio' ? activeProject?.id : null, (type) => {
    if (type === 'canvas.updated' || type === 'timeline.updated' || type === 'creation.updated') {
      void hydrateProject(activeProject!.id)
    }
  })

  const backToLibrary = React.useCallback(() => {
    const previousProjectId = activeProjectIdRef.current
    flushConversationsNow(previousProjectId)
    const unbindPersistence = projectPersistenceUnbindRef.current
    projectPersistenceUnbindRef.current = null
    unbindPersistence?.()
    activeProjectIdRef.current = null
    setDesktopActiveProjectId(null)
    setActiveProject(null)
    useCanvasOpeningStore.setState({ projectId: '' })
    setView('library')
    navigate(buildStudioUrl(), { replace: false })
    releaseWorkbenchProjectRuntimeState()
    refreshProjects()
  }, [navigate, refreshProjects])

  // Show the shell during reading without changing the active project or its save binding.
  // Store hydration can finish before React commits setView('studio'). Keep the shell through that gap.
  const showWorkbench = view === 'studio' || projectReading || Boolean(openingProjectId && openingProjectId === hydratedProjectId)
  const viewContent = !showWorkbench ? (
      <>
        <ProjectLibraryPage
          projects={projects}
          onOpenProject={openProject}
          onDeleteProject={deleteProject}
          onRenameProject={renameProject}
          onNewProject={() => void newProject()}
          onOpenFolder={() => void openWorkspaceFolder()}
          onOpenArchive={openArchivedProject}
          beforeExport={beforeProjectExport}
          onRevealProjectFolder={revealProjectFolder}
          onOpenModelCatalog={() => openSettings('models')}
          onOpenSettings={() => openSettings('file')}
          hasTextModel={hasTextModel}
        />
        {settingsOpened ? (
          <SettingsDialog initialTab={settingsTab} onClose={() => setSettingsOpened(false)} />
        ) : null}
        <ConfirmDialogHost />
      </>
    ) : (
      <div className={cn('oxlyc-studio-app w-full h-screen min-h-0 bg-oxlyc-bg')} aria-label={t('studio.aria')}>
        <WorkbenchShell
          generation={<GenerationCanvasEntry />}
          generationAiLayout={generationAiCollapsed ? 'overlay' : 'sidebar'}
          generationAi={
            <React.Suspense fallback={null}>
              <CanvasAssistantEntry defaultCollapsed />
            </React.Suspense>
          }
          projectId={activeProject?.id ?? null}
          projectName={activeProject?.name}
          onBackToLibrary={backToLibrary}
          onOpenModelCatalog={() => openSettings('models')}
          onOpenSettings={() => openSettings('file')}
          onRenameProject={activeProject ? name => renameProject(activeProject.id, name) : undefined}
          projects={projects}
          onOpenProject={(projectId) => { void hydrateProject(projectId) }}
          onOpenProjectCanvas={(projectId, canvasId) => { void openProjectCanvas(projectId, canvasId) }}
          projectLibrary={({ openProjectCanvas: openCanvasFromLibrary, leaveLibrary }) => (
            <ProjectLibraryPage
              embedded
              projects={projects}
              onOpenProject={openProject}
              onOpenProjectCanvas={openCanvasFromLibrary}
              activeProjectId={activeProject?.id ?? null}
              activeProjectCanvases={activeProjectCanvases}
              onRenameProjectCanvas={renameProjectScene}
              onDeleteProjectCanvas={deleteProjectScene}
              onRevealProjectCanvasFolder={revealProjectSceneFolder}
              onDeleteProject={deleteProject}
              onRenameProject={renameProject}
              onNewProject={() => newProject(leaveLibrary)}
              onOpenFolder={() => { leaveLibrary(); void openWorkspaceFolder() }}
              onOpenArchive={id => { leaveLibrary(); openArchivedProject(id) }}
              beforeExport={beforeProjectExport}
              onRevealProjectFolder={revealProjectFolder}
              onOpenModelCatalog={() => openSettings('models')}
              hasTextModel={hasTextModel}
            />
          )}
        />

        {settingsOpened ? (
          <SettingsDialog initialTab={settingsTab} onClose={() => setSettingsOpened(false)} />
        ) : null}

        {handbookOpened ? (
          <React.Suspense fallback={null}>
            <HandbookPanel opened={handbookOpened} onClose={() => setHandbookOpened(false)} />
          </React.Suspense>
        ) : null}

        <ConfirmDialogHost />
      </div>
    )

  return (
    <>
      <React.Suspense fallback={null}>{viewContent}</React.Suspense>
      <InterfaceScalePicker welcome />
      {newProjectSpec && (
        <NewProjectDialog
          onCancel={() => setNewProjectSpec(null)}
          onCreate={(name, parentPath) => createAndOpenProject({ ...newProjectSpec, name, parentPath })}
        />
      )}
      {activeProject && <DramaConversationEntry key={activeProject.id} projectId={activeProject.id} />}
    </>
  )
}
