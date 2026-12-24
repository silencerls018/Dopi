import { uiText } from '../../../electron/i18n/uiText'
import React from 'react'
import { useTranslation } from 'react-i18next'
import { cn } from '../../utils/cn'
import { CreationAssistants } from './CreationAssistants'
import { useSceneRequest } from './openScriptScene'
import SceneActions from './SceneActions'
import type { WorkbenchDocument } from '../workbenchTypes'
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
import type { ScriptScene } from './scriptOutline'
import { SceneReviewModal } from './SceneReviewModal'
import { addReviewedSceneBreaks, parseDocumentScenes, setSceneBoundary } from './scriptStructure'
import ArchivedPromptViewer from './ArchivedPromptViewer'
import { editableDirectorPrompt, archivedPromptSelectionKey, type ArchivedPromptSelection } from './directorPromptArchive'
import { setCreationBackgroundMode, useCreationBackgroundMode } from './creationBackgroundPreference'
import './creation-background.css'
import './creationStudio.css'
import './sceneTools.css'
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
  const [review, setReview] = React.useState(false)
  const [asked, setAsked] = React.useState(0)
  const [crew, setCrew] = React.useState(false)
  const [focusStart, setFocusStart] = React.useState(false)
  const [boundary, setBoundary] = React.useState<{ before: WorkbenchDocument; after: WorkbenchDocument }>()
  const pendingScene = useSceneRequest(s => s.pending)
  const autoOpen = useWorkbenchStore(s => s.creationAssistantAutoOpen)
  const plan = useWorkbenchStore(s => s.storyboardPlan)
  const committed = useWorkbenchStore(s => s.storyboardPlanCommitted)
  const board = useWorkbenchStore(s => s.storyboardEditorOpen)
  const setBoard = useWorkbenchStore(s => s.setStoryboardEditorOpen)
  const doc = useWorkbenchStore(s => s.workbenchDocument)
  const [selectedScene, setSelectedScene] = React.useState<ScriptScene | null>(null)
  const [shotIndex, setShotIndex] = React.useState<number | null>(null)
  const [prompt, setPrompt] = React.useState<ArchivedPromptSelection | null>(null)
  const [writing, setWriting] = React.useState(() => Boolean(doc.title || extractWorkbenchDocumentText(doc)))
  const [outline, setOutline] = React.useState<boolean>()
  const firstPrompt = React.useRef('')
  const [blank, setBlank] = React.useState(false)
  const taskEpoch = useProjectTaskHistoryState(s => s.epochs[projectId] ?? 0)
  const request = useScriptReturn(s => s.request)
  const text = React.useMemo(() => extractWorkbenchDocumentText(doc), [doc])
  const scenes = React.useMemo(() => parseDocumentScenes(doc, text), [doc, text])
  // A deleted scene heading can leave the next scene at the same ordinal. Do not edit that scene by accident.
  const scene = selectedScene && scenes.find(item => item.id === selectedScene.id && item.code === selectedScene.code &&
    item.startLine === selectedScene.startLine) || null
  const shot = board ? plan?.shots.find(item => item.index === shotIndex) : null
  const hasArchives = useDirectorPromptArchiveStore(s => s.entries.length > 0)
  const welcome = !hasArchives && !text && !writing && !plan && !doc.canvasLinks?.length && !doc.title && !prompt
  const storyboard = board || (blank && !plan)
  const canNavigate = !welcome
  const showOutline = canNavigate && (outline ?? !storyboard)
  const openSource = React.useCallback((selection: ScriptScene | null) => {
    setSelectedScene(selection); setShotIndex(null); setPrompt(null); setBlank(false); setBoard(false)
  }, [setBoard])
  const { importing, importScript } = useScriptImport(projectId, () => { setWriting(true); setOutline(undefined); openSource(null) })
  React.useEffect(() => {
    if (!pendingScene) return
    useSceneRequest.setState({ pending: undefined })
    if (pendingScene.projectId !== projectId) return
    const found = scenes.find(s => s.id === pendingScene.scene.id && s.code === pendingScene.scene.code)
    if (found) { openSource(found); setOutline(undefined) }
    else toast(t('creationAi.studio.missing'), 'warning')
  }, [pendingScene, projectId, scenes, openSource, t])
  React.useEffect(() => { if (focusStart) setFocusStart(false) }, [focusStart])
  React.useEffect(() => { if (boundary && doc !== boundary.after) setBoundary(undefined) }, [boundary, doc])
  const applyStructure = (adjusted: WorkbenchDocument, line: number) => {
    const store = useWorkbenchStore.getState()
    if (store.workbenchDocument !== doc || line < 0 || adjusted === doc) return false
    const changed = parseDocumentScenes(adjusted, text)
    if (changed.length === scenes.length) return false
    store.setWorkbenchDocument(adjusted)
    setBoundary({ before: doc, after: useWorkbenchStore.getState().workbenchDocument })
    openSource(changed.find(s => s.startLine <= line && line <= s.endLine) ?? null)
    return true
  }
  const adjust = (line: number, action: 'split' | 'merge') => {
    if (!applyStructure(setSceneBoundary(doc, line, action), line)) toast(t('creationAi.studio.noSplit'), 'warning')
  }
  const undoBoundary = boundary && doc === boundary.after ? () => {
    const store = useWorkbenchStore.getState()
    if (store.workbenchDocument === boundary.after) {
      store.setWorkbenchDocument({ ...boundary.before, updatedAt: Date.now() })
      setBoundary(undefined)
      openSource(null)
    }
  } : undefined
  React.useEffect(() => { setPrompt(null); setShotIndex(null) }, [taskEpoch])
  React.useEffect(() => {
    if (selectedScene && !scene) setSelectedScene(null)
  }, [selectedScene, scene])
  React.useEffect(() => {
    if (plan) setBlank(false)
  }, [plan])
  React.useEffect(() => {
    if (autoOpen) {
      setCrew(false)
      setCollapsed(false)
      useWorkbenchStore.getState().setCreationAssistantAutoOpen(false)
    }
  }, [autoOpen, setCollapsed])
  React.useEffect(() => {
    if (!request) return
    if (request.projectId !== projectId) { useScriptReturn.setState({ request: null }); return }
    const matches = scenes.filter(item => item.code === request.link.sceneCode)
    setSelectedScene(matches.length === 1 ? matches[0] : null)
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
      {showOutline && <CreationOutline scenes={scenes} text={text} activeSceneId={scene?.id ?? null} activeShotIndex={shotIndex}
        activePromptKey={prompt ? archivedPromptSelectionKey(prompt) : ''} importScript={importScript} importing={importing}
        onReview={text && !storyboard && !prompt ? () => { setOutline(undefined); setReview(true) } : undefined}
        onSelectFull={() => { setOutline(undefined); openSource(null) }}
        onSelectScene={item => { setOutline(undefined); openSource(item) }}
        onSelectShot={(index, item) => { setSelectedScene(item ?? null); setShotIndex(index); setPrompt(null); setOutline(undefined) }}
        onSelectPrompt={item => {
          openSource(scenes.find(s => s.code === item.sceneCode) ?? null)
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
          : welcome ? <CreationStart write={() => setWriting(true)} load={importScript} importing={importing} onLoaded={focus => { setFocusStart(!!focus); setWriting(true); openSource(null) }} />
          : <WorkbenchEditor key={scene?.id ?? 'full'} scene={scene} startWriting={!request && ((!text && writing) || focusStart)}
              onAsk={() => { setAsked(n => n + 1); setCrew(false); setCollapsed(false) }}
              onSplit={text ? line => adjust(line, 'split') : undefined} />}
        </div>
        {!storyboard && !prompt && !welcome && <SceneActions key={scene?.id || 'full'} projectId={projectId} text={text}
          scene={scene} scenes={scenes} onMerge={() => scene && adjust(scene.startLine, 'merge')} onUndo={undoBoundary}/>}
        {!storyboard && !prompt && !!doc.canvasLinks?.length && <LinkedShots links={doc.canvasLinks} sceneCode={scene?.code}/>}
      </div>
    </div>
    {review && <SceneReviewModal projectId={projectId} document={doc} scene={scene} scenes={scenes} text={text}
      onApply={lines => applyStructure(addReviewedSceneBreaks(doc, lines), Math.min(...lines))} onClose={() => setReview(false)} />}
    <CreationAssistants projectId={projectId} closed={collapsed} asked={asked} crew={crew} select={setCrew}
        activeScene={scene} activeShot={shot || null} useSelection={!storyboard && !prompt}
        currentPrompt={prompt ? { label: uiText('currentPrompt', { value1: prompt.sceneCode, value2: prompt.variant }) +
          (prompt.unit.editedPrompt !== undefined ? ' · ' + t('creationAi.studio.edited') : ''), text: editableDirectorPrompt(prompt.unit) } : undefined}
        onCollapse={() => setCollapsed(true)} />
  </section>
}
