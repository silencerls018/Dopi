import { uiText } from '../../../electron/i18n/uiText'
import React from 'react'
import { useTranslation } from 'react-i18next'
import { cn } from '../../utils/cn'
import CreationAiPanel from './CreationAiPanel'
import WorkbenchEditor from './WorkbenchEditor'
import StoryboardPlanEditor from './storyboard/StoryboardPlanEditor'
import CreationOutline from './CreationOutline'
import { OxlycAILabel, WorkbenchButton } from '../../design'
import { useWorkbenchStore } from '../workbenchStore'
import { extractWorkbenchDocumentText } from './creationAiModes'
import { parseScriptScenes } from './scriptOutline'
import { readWindowUrlParam } from '../windowUrlParam'
import { saveCreationReadingContext } from './roleReadingContext'
import ArchivedPromptViewer from './ArchivedPromptViewer'
import { archivedPromptSelectionKey } from './ScenePromptArchiveTree'
import type { ArchivedPromptSelection } from './directorPromptArchive'
import { setCreationBackgroundMode, useCreationBackgroundMode } from './creationBackgroundPreference'
import './creation-background.css'
import { useProjectTaskHistoryState } from '../project/projectTaskHistoryState'
import { getDesktopActiveProjectId } from '../../desktop/activeProject'

export default function CreationWorkspace(): JSX.Element {
  const { t } = useTranslation()
  const backgroundMode = useCreationBackgroundMode()
  // 创作助手默认展开成编辑器右侧的 344px 侧栏（用户拍板 2026-07-25：回到 3c2fe821 之前的常驻右栏）。
  // 收起态放 store（非本地 useState）→ 跨页面/跨导航不重置，收起「粘住」（根治 3c2fe821 本地 useState 每次进页重置的问题）。
  const collapsed = useWorkbenchStore((s) => s.creationAiCollapsed)
  const setCollapsed = useWorkbenchStore((s) => s.setCreationAiCollapsed)
  // 一次性信号：打开示例/新项目时自动展开助手，让「拆镜头」CTA 一眼可见，消费后清掉。
  const autoOpen = useWorkbenchStore((s) => s.creationAssistantAutoOpen)
  const setAutoOpen = useWorkbenchStore((s) => s.setCreationAssistantAutoOpen)
  // 原稿与分镜是同一创作阶段的两个工作面；方案存在后始终给出明确入口，避免“内容被替换”的错觉。
  const storyboardPlan = useWorkbenchStore((s) => s.storyboardPlan)
  const storyboardPlanCommitted = useWorkbenchStore((s) => s.storyboardPlanCommitted)
  const storyboardEditorOpen = useWorkbenchStore((s) => s.storyboardEditorOpen)
  const setStoryboardEditorOpen = useWorkbenchStore((s) => s.setStoryboardEditorOpen)
  const workbenchDocument = useWorkbenchStore((s) => s.workbenchDocument)
  const [activeSceneId, setActiveSceneId] = React.useState<string | null>(null)
  const [activeShotIndex, setActiveShotIndex] = React.useState<number | null>(null)
  const [activePrompt, setActivePrompt] = React.useState<ArchivedPromptSelection | null>(null)
  const projectId = getDesktopActiveProjectId()
  const taskEpoch = useProjectTaskHistoryState((state) => state.epochs[projectId] ?? 0)
  React.useEffect(() => { setActivePrompt(null); setActiveShotIndex(null) }, [taskEpoch, projectId])
  const scenes = React.useMemo(
    () => parseScriptScenes(extractWorkbenchDocumentText(workbenchDocument)),
    [workbenchDocument],
  )
  const activeScene = scenes.find((scene) => scene.id === activeSceneId) || null
  const activeShot = storyboardPlan?.shots.find((shot) => shot.index === activeShotIndex) || null
  React.useEffect(() => {
    const fullScript = extractWorkbenchDocumentText(workbenchDocument)
    const lines = fullScript.replace(/\r\n?/g, '\n').split('\n')
    const currentLabel = activePrompt
      ? `当前提示词 ${activePrompt.sceneCode} · ${activePrompt.variant}`
      : activeShot ? `当前镜头 ${activeShot.index}` : activeScene ? `当前场次 ${activeScene.title}` : '当前页面（全文）'
    const currentText = activePrompt
      ? activePrompt.unit.prompt
      : activeShot
      ? [`镜头 ${activeShot.index}`, activeShot.sceneId && `所属场次：${activeShot.sceneId}`, `提示词：${activeShot.prompt}`, `时长：${activeShot.durationSec}秒`].filter(Boolean).join('\n')
      : activeScene ? lines.slice(activeScene.startLine, activeScene.endLine + 1).join('\n') : fullScript
    saveCreationReadingContext(readWindowUrlParam('projectId') || '', { scriptTitle: workbenchDocument.title, fullScript, currentLabel, currentText })
  }, [activePrompt, activeScene, activeShot, workbenchDocument])
  React.useEffect(() => {
    if (activeSceneId && !scenes.some((scene) => scene.id === activeSceneId)) setActiveSceneId(null)
  }, [activeSceneId, scenes])
  React.useEffect(() => {
    if (autoOpen) {
      setCollapsed(false)
      setAutoOpen(false)
    }
  }, [autoOpen, setAutoOpen, setCollapsed])

  return (
    <section
      className={cn(
        'workbench-creation relative',
        'w-full h-full min-w-0 min-h-0',
        'pt-[22px] px-6 pb-6',
        'bg-workbench-bg',
        collapsed
          ? 'grid'
          : cn(
              'grid grid-cols-[minmax(0,1fr)_344px] gap-5',
              // 断点 1120→880（2026-08-07 飞书反馈「为什么变成上下了」）：1120 太宽，
              // 常规窗口就触发上下堆叠，违背「常驻右栏」拍板（2026-07-25）；右栏 344 + 主区
              // 最小可用 ~536 = 880 以下才真正需要堆叠。
              'max-[880px]:grid-cols-[minmax(0,1fr)] max-[880px]:grid-rows-[minmax(420px,1fr)_minmax(320px,42vh)]',
            ),
      )}
      aria-label={t('creationAi.workspace.aria')}
      data-creation-background={backgroundMode}
    >
      <div className="min-w-0 min-h-0 flex gap-3">
        <CreationOutline
          starfieldEnabled={backgroundMode === 'starfield'}
          onToggleStarfield={() => setCreationBackgroundMode(backgroundMode === 'starfield' ? 'plain' : 'starfield')}
          activeSceneId={activeSceneId}
          activeShotIndex={activeShotIndex}
          activePromptKey={activePrompt ? archivedPromptSelectionKey(activePrompt) : ''}
          onSelectFull={() => { setActiveSceneId(null); setActiveShotIndex(null); setActivePrompt(null) }}
          onSelectScene={(scene) => { setActiveSceneId(scene.id); setActiveShotIndex(null); setActivePrompt(null) }}
          onSelectShot={(index) => { setActiveShotIndex(index); setActivePrompt(null) }}
          onSelectPrompt={(selection) => {
            setActiveSceneId(scenes.find((scene) => scene.code === selection.sceneCode)?.id ?? null)
            setActiveShotIndex(null)
            setStoryboardEditorOpen(false)
            setActivePrompt(selection)
          }}
        />
        <div className="min-w-0 min-h-0 flex-1 flex flex-col gap-2">
        {storyboardPlan ? (
          <div
            className="creation-surface-tabs h-9 shrink-0 flex items-center justify-between gap-3 p-0.5 border border-oxlyc-line rounded-oxlyc bg-oxlyc-paper"
            role="tablist"
            aria-label={t('creationAi.workspace.surfacesAria')}
          >
            <div className="flex items-center gap-0.5">
              {(
                [
                  { label: t('creationAi.workspace.source'), active: !storyboardEditorOpen, open: false },
                  { label: t('creationAi.workspace.storyboard'), active: storyboardEditorOpen, open: true },
                ] as const
              ).map((tab) => (
                <button
                  key={tab.label}
                  type="button"
                  role="tab"
                  aria-selected={tab.active}
                  onClick={() => { setActivePrompt(null); setStoryboardEditorOpen(tab.open) }}
                  className={cn(
                    'h-7 px-3 rounded-oxlyc-sm text-caption font-semibold cursor-pointer',
                    'transition-[background,color,box-shadow] duration-[var(--oxlyc-transition-fast)]',
                    tab.active
                      ? 'bg-oxlyc-ink-10 text-oxlyc-ink shadow-oxlyc-sm'
                      : 'bg-transparent text-oxlyc-ink-40 hover:text-oxlyc-ink-60',
                  )}
                >
                  {tab.label}
                </button>
              ))}
            </div>
            <span
              className={cn('mr-2 text-micro', storyboardPlanCommitted ? 'text-workbench-success' : 'text-oxlyc-accent')}
            >
              {storyboardPlanCommitted ? t('creationAi.workspace.committed') : t('creationAi.workspace.draft')}
            </span>
          </div>
        ) : null}
        <div className="min-h-0 flex-1" data-creation-surface={activePrompt ? 'prompt' : storyboardEditorOpen ? 'storyboard' : 'source'}>
          {activePrompt
            ? <ArchivedPromptViewer
                selection={activePrompt}
                onClose={() => setActivePrompt(null)}
                onTextChange={(editedPrompt) => setActivePrompt((current) => current ? {
                  ...current,
                  unit: { ...current.unit, editedPrompt },
                } : null)}
              />
            : storyboardEditorOpen ? <StoryboardPlanEditor /> : <WorkbenchEditor scene={activeScene} />}
        </div>
        </div>
      </div>
      {collapsed ? (
        <WorkbenchButton
          className={cn(
            'absolute top-[22px] right-6 z-[20]',
            'inline-flex items-center gap-2 h-9 pl-[10px] pr-[14px]',
            'border border-oxlyc-line rounded-full bg-oxlyc-paper text-oxlyc-ink',
            'text-body-sm font-medium shadow-oxlyc-sm cursor-pointer',
            'hover:shadow-oxlyc-md hover:-translate-y-px',
          )}
          aria-label={t('creationAi.workspace.expandAssistant')}
          onClick={() => setCollapsed(false)}
        >
          <OxlycAILabel markSize={18} wordSize={13} suffix={t('creationAi.workspace.assistantSuffix')} />
        </WorkbenchButton>
      ) : null}
      <div className={collapsed ? 'hidden' : 'min-h-0 min-w-0 h-full'} aria-hidden={collapsed || undefined}>
        <CreationAiPanel activeScene={activeScene} activeShot={activeShot}
          currentPrompt={activePrompt ? { label: uiText('currentPrompt', { value1: activePrompt.sceneCode, value2: activePrompt.variant }), text: activePrompt.unit.prompt } : undefined}
          onCollapse={() => setCollapsed(true)} />
      </div>
    </section>
  )
}
