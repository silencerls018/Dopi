import { uiText } from '../../../electron/i18n/uiText'
import React from 'react'
import { useTranslation } from 'react-i18next'
import { cn } from '../../utils/cn'
import { CreationBotPanel } from './CreationBotPanel'
import WorkbenchEditor from './WorkbenchEditor'
import StoryboardPlanEditor from './storyboard/StoryboardPlanEditor'
import CreationOutline from './CreationOutline'
import { IconLayoutGrid, IconLayoutSidebarLeftCollapse, IconLayoutSidebarLeftExpand, IconLayoutSidebarRightExpand, IconSparkles } from '@tabler/icons-react'
import { WorkbenchIconButton } from '../../design'
import { toast } from '../../ui/toast'
import { useProjectCanvasStore } from '../project/projectCanvasStore'
import { addShot } from '../generationCanvas/agent/storyboardPlanEdits'
import { BlankStoryboard, CreationStart } from './CreationStart'
import { useScriptImport } from './useScriptImport'
import { useDirectorPromptArchiveStore } from './directorPromptArchiveStore'
import { useScriptReturn } from './scriptLinks'
import { LinkedShots } from './LinkedShots'
import { useWorkbenchStore } from '../workbenchStore'
import { extractWorkbenchDocumentText } from './creationAiModes'
import { parseScriptScenes } from './scriptOutline'
import ArchivedPromptViewer from './ArchivedPromptViewer'
import { editableDirectorPrompt, archivedPromptSelectionKey, type ArchivedPromptSelection } from './directorPromptArchive'
import { setCreationBackgroundMode, useCreationBackgroundMode } from './creationBackgroundPreference'
import './creation-background.css'
import './creationStudio.css'
import { useProjectTaskHistoryState } from '../project/projectTaskHistoryState'
import { getDesktopActiveProjectId } from '../../desktop/activeProject'

export default function CreationWorkspace() {
  const projectId = useProjectCanvasStore(state => state.projectId) || getDesktopActiveProjectId()
  return <ProjectCreation key={projectId} projectId={projectId} />
}

function ProjectCreation({ projectId }: { projectId: string }) {
  const { t } = useTranslation()
  const background = useCreationBackgroundMode()
  const collapsed = useWorkbenchStore(s => s.creationAiCollapsed)
  const setCollapsed = useWorkbenchStore(s => s.setCreationAiCollapsed)
  const autoOpen = useWorkbenchStore(s => s.creationAssistantAutoOpen)
  const plan = useWorkbenchStore(s => s.storyboardPlan)
  const committed = useWorkbenchStore(s => s.storyboardPlanCommitted)
  const board = useWorkbenchStore(s => s.storyboardEditorOpen)
  const setBoard = useWorkbenchStore(s => s.setStoryboardEditorOpen)
  const doc = useWorkbenchStore(s => s.workbenchDocument)
  const [sceneId, setSceneId] = React.useState<string | null>(null)
  const [shotIndex, setShotIndex] = React.useState<number | null>(null)
  const [prompt, setPrompt] = React.useState<ArchivedPromptSelection | null>(null)
  const [writing, setWriting] = React.useState(() => Boolean(doc.title || extractWorkbenchDocumentText(doc)))
  const [outline, setOutline] = React.useState<boolean>()
  const firstPrompt = React.useRef('')
  const [blank, setBlank] = React.useState(false)
  const taskEpoch = useProjectTaskHistoryState(s => s.epochs[projectId] ?? 0)
  const request = useScriptReturn(s => s.request)
  const text = React.useMemo(() => extractWorkbenchDocumentText(doc), [doc])
  const scenes = React.useMemo(() => parseScriptScenes(text), [text])
  const scene = scenes.find(item => item.id === sceneId) || null
  const shot = board ? plan?.shots.find(item => item.index === shotIndex) : null
  const hasArchives = useDirectorPromptArchiveStore(s => s.entries.length > 0)
  const welcome = !hasArchives && !text && !writing && !plan && !doc.canvasLinks?.length && !doc.title && !prompt
  const storyboard = board || (blank && !plan)
  const canNavigate = !welcome
  const showOutline = canNavigate && (outline ?? !storyboard)
  const openSource = (id: string | null) => {
    setSceneId(id); setShotIndex(null); setPrompt(null); setBlank(false); setBoard(false)
  }
  const { importing, importScript } = useScriptImport(projectId, () => { setWriting(true); setOutline(undefined); openSource(null) })
  React.useEffect(() => { setPrompt(null); setShotIndex(null) }, [taskEpoch])
  React.useEffect(() => {
    if (sceneId && !scene) setSceneId(null)
  }, [sceneId, scene])
  React.useEffect(() => {
    if (plan) setBlank(false)
  }, [plan])
  React.useEffect(() => {
    if (autoOpen) {
      setCollapsed(false)
      useWorkbenchStore.getState().setCreationAssistantAutoOpen(false)
    }
  }, [autoOpen, setCollapsed])
  React.useEffect(() => {
    if (!request) return
    if (request.projectId !== projectId) { useScriptReturn.setState({ request: null }); return }
    const matches = scenes.filter(item => item.code === request.link.sceneCode)
    setSceneId(matches.length === 1 ? matches[0].id : null)
    setShotIndex(null); setPrompt(null); setBlank(false); setBoard(false)
    if (request.link.sceneCode && matches.length !== 1) {
      useScriptReturn.setState({ request: null })
      toast(t('creationAi.studio.missing'), 'warning')
    }
  }, [request, projectId, scenes, setBoard, t])
  const changeSurface = (toBoard: boolean) => {
    setPrompt(null); setShotIndex(null)
    if (toBoard && !blank && !plan) firstPrompt.current = useWorkbenchStore.getState().creationSelectionText
    setBlank(toBoard && !plan); setBoard(toBoard && !!plan)
  }
  const addFirst = () => {
    const state = useWorkbenchStore.getState()
    if (state.storyboardPlan) return
    const first = addShot({ title: doc.title, shots: [], anchors: [] })
    state.setStoryboardPlan({ ...first, shots: [{ ...first.shots[0], prompt: firstPrompt.current,
      ...(scene && { sceneId: scene.code }) }] })
    setShotIndex(1); setBlank(false); setBoard(true)
  }
  return <section className={cn('workbench-creation creation-studio relative', 'w-full h-full min-w-0 min-h-0',
    collapsed ? 'grid' : 'grid grid-cols-[minmax(0,1fr)_344px] gap-5')}
    data-creation-background={background} data-assistant={collapsed ? 'closed' : 'open'} aria-label={t('creationAi.workspace.aria')}>
    <div className="creation-stage" onKeyDown={event => {
      if (event.key === 'Escape' && outline) setOutline(false)
    }} data-outline={showOutline ? outline ? 'open' : 'auto' : 'closed'}>
      {showOutline && outline && <button type="button" className="creation-scrim" aria-label={t('common.cancel')} onClick={() => setOutline(false)} />}
      {showOutline && <CreationOutline activeSceneId={sceneId} activeShotIndex={shotIndex}
        activePromptKey={prompt ? archivedPromptSelectionKey(prompt) : ''} importScript={importScript} importing={importing}
        onSelectFull={() => { setOutline(undefined); openSource(null) }}
        onSelectScene={item => { setOutline(undefined); openSource(item.id) }}
        onSelectShot={(index, item) => { setSceneId(item?.id ?? null); setShotIndex(index); setPrompt(null); setOutline(undefined) }}
        onSelectPrompt={item => {
          openSource(scenes.find(s => s.code === item.sceneCode)?.id ?? null)
          setOutline(undefined); setPrompt(item)
        }} />}
      <div className="creation-sheet">
        <header className="creation-bar">
          {canNavigate && <WorkbenchIconButton label={t('creationAi.studio.outlineToggle')}
            className="creation-directory-toggle" icon={<><IconLayoutSidebarLeftCollapse size={17}/><IconLayoutSidebarLeftExpand size={17}/></>}
            onClick={event => {
              const parent = event.currentTarget.closest('.creation-stage')
              const visible = parent?.querySelector('.creation-outline')?.getClientRects().length
              setOutline(!visible)
            }} />}
          <div className="creation-switch" role="tablist" aria-label={t('creationAi.workspace.surfacesAria')}>
            {[false, true].map(toBoard => <button type="button" role="tab" key={String(toBoard)}
              aria-selected={storyboard === toBoard} onClick={() => changeSurface(toBoard)}>
              {t(toBoard ? 'creationAi.workspace.storyboard' : 'creationAi.workspace.source')}</button>)}
          </div>
          <span className="creation-bar-note">{plan && storyboard ? t(committed ? 'creationAi.workspace.committed' : 'creationAi.workspace.draft') : doc.title}</span>
          <button className="creation-star-toggle" type="button" aria-label={t('creationAi.workspace.starfieldBackground')}
            title={t('creationAi.workspace.backgroundToggleHint')} aria-pressed={background === 'starfield'}
            onClick={() => setCreationBackgroundMode(background === 'starfield' ? 'plain' : 'starfield')}><IconSparkles size={17} /></button>
          {!welcome && <WorkbenchIconButton label={t('creationAi.studio.canvas')} icon={<IconLayoutGrid size={17} />}
            onClick={() => useWorkbenchStore.getState().setWorkspaceMode('generation')} />}
          {collapsed && <WorkbenchIconButton label={t('creationAi.workspace.expandAssistant')}
            icon={<IconLayoutSidebarRightExpand size={18} />} onClick={() => setCollapsed(false)} />}
        </header>
        <div className="creation-surface" data-creation-surface={prompt ? 'prompt' : storyboard ? 'storyboard' : 'source'}>
          {prompt ? <ArchivedPromptViewer selection={prompt} onClose={() => setPrompt(null)}
            onTextChange={editedPrompt => setPrompt(current => current ? { ...current, unit: { ...current.unit, editedPrompt } } : null)} />
          : storyboard ? plan ? <StoryboardPlanEditor /> : <BlankStoryboard start={addFirst} />
          : welcome ? <CreationStart write={() => setWriting(true)} load={importScript} importing={importing} onLoaded={() => { setWriting(true); openSource(null) }} />
          : <WorkbenchEditor key={scene?.id ?? 'full'} scene={scene} startWriting={writing && !text && !request} />}
        </div>
        {!storyboard && !prompt && !!doc.canvasLinks?.length && <LinkedShots links={doc.canvasLinks} sceneCode={scene?.code}/>}
      </div>
    </div>
    <div className={collapsed ? 'hidden' : 'creation-assistant'} aria-hidden={collapsed || undefined}>
      <CreationBotPanel activeScene={scene} activeShot={shot || null} useSelection={!storyboard && !prompt}
        currentPrompt={prompt ? { label: uiText('currentPrompt', { value1: prompt.sceneCode, value2: prompt.variant }) +
          (prompt.unit.editedPrompt !== undefined ? ' · ' + t('creationAi.studio.edited') : ''), text: editableDirectorPrompt(prompt.unit) } : undefined}
        onCollapse={() => setCollapsed(true)} />
    </div>
  </section>
}
