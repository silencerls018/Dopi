import React from 'react'
import { useTranslation } from 'react-i18next'
import { OxlycAILabel } from '../../../design/identity'
import { WorkbenchButton } from '../../../design/workbenchActions'
import { cn } from '../../../utils/cn'
import { useGenerationCanvasStore } from '../store/generationCanvasStore'
import { isScriptCanvasFile, namedScriptFile } from '../model/scriptDocument'
import { getDesktopActiveProjectId, subscribeDesktopActiveProjectIdChange } from '../../../desktop/activeProject'
import { useProjectTaskHistoryState } from '../../project/projectTaskHistoryState'
import { useCanvasPetEnabled } from './pet/petPreference'
import { AssistantFileInbox, assistantFileDropHandlers, createAssistantFileInbox } from './pet/assistantFileDrop'
import { CANVAS_BLANK_CLICK_EVENT } from './canvasPointerGestureModel'
import type { PetMemory } from './pet/petLife'
import type { PetMood } from './pet/petChat'
import type { PetNodePin, PetWire } from './pet/petNodeReference'
import type { PetScriptTurn } from './pet/petScriptTurn'
import type { PetWorkCue, PetWorkPhase } from './pet/petWork'
import { useProjectCanvasStore } from '../../project/projectCanvasStore'
import { useWorkbenchStore } from '../../workbenchStore'
import { CANVAS_ASSISTANT_ID, canvasNativeAssistantRoleId } from '../../../../electron/shared/canvasAssistant'
import { isProjectConversationReady, subscribeConversations } from '../../ai/conversationPersistence'
import { getActiveThread, getActiveThreadId } from '../../ai/conversationThreads'
import { readCanvasAssistantPreferences } from '../agent/canvasAssistantPreferences'

const CanvasAssistantPanel = React.lazy(() => import('./CanvasAssistantPanel'))
const CanvasPet = React.lazy(() => import('./pet/CanvasPet'))

type CanvasAssistantEntryProps = {
  defaultCollapsed?: boolean
  onCollapsedChange?: (collapsed: boolean) => void
}

function CanvasAssistantLauncher({ onOpen }: { onOpen: (files?: File[]) => void }): JSX.Element {
  const { t } = useTranslation()
  return (
    <aside
      {...assistantFileDropHandlers(files => onOpen(files))}
      className={cn('generation-canvas-v2-assistant', 'block w-auto h-auto rounded-full')}
      data-collapsed="true"
      aria-label={t('generationCommon.canvas.assistantLauncher')}
    >
      <WorkbenchButton
        className={cn(
          'generation-canvas-v2-assistant__launcher',
          'inline-flex items-center gap-2 h-9 pl-[10px] pr-[14px]',
          'border border-oxlyc-line rounded-full',
          'bg-oxlyc-paper text-oxlyc-ink font-[inherit] text-body-sm font-medium',
          'shadow-oxlyc-sm cursor-pointer',
          'hover:shadow-oxlyc-md hover:-translate-y-px',
        )}
        onClick={() => onOpen()}
      >
        <OxlycAILabel markSize={18} wordSize={13} suffix="AI" suffixVariant="dot" />
      </WorkbenchButton>
    </aside>
  )
}

export default function CanvasAssistantEntry({
  defaultCollapsed = true,
  onCollapsedChange,
}: CanvasAssistantEntryProps): JSX.Element {
  const projectId = React.useSyncExternalStore(subscribeDesktopActiveProjectIdChange, getDesktopActiveProjectId) ?? ''
  const resetAt = useProjectTaskHistoryState(state => state.cutoffs[projectId] ?? 0)
  const collapsed = useGenerationCanvasStore((state) => state.generationAiCollapsed)
  const messagesLength = useGenerationCanvasStore((state) => state.generationAiMessages.length)
  const hasDraft = useGenerationCanvasStore((state) => !!state.generationAiDraft.trim())
  const setCollapsed = useGenerationCanvasStore((state) => state.setGenerationAiCollapsed)
  const petEnabled = useCanvasPetEnabled()
  const petFocus = React.useRef(false)
  const memory = React.useRef<PetMemory>({})
  const canvasId = useProjectCanvasStore(state => state.activeCanvasId) || ''
  const { scope, inbox } = React.useMemo(() => ({
    scope: JSON.stringify([projectId, canvasId, resetAt]),
    inbox: createAssistantFileInbox(),
  }), [projectId, canvasId, resetAt])
  const [meeting, setMeeting] = React.useState<{
    actor: HTMLButtonElement; scope: string; pin?: PetNodePin; releasedSelection?: readonly string[]
  }>()
  const [mood, react] = React.useState<PetMood>('listening')
  const [actor, setActor] = React.useState<HTMLButtonElement | null>(null)
  const [turn, setTurn] = React.useState<PetScriptTurn>()
  const [draftDocument, setDraftDocument] = React.useState<string>()
  const [job, setJob] = React.useState<{ phase: PetWorkPhase; cue?: PetWorkCue; wire?: PetWire; scope?: string }>({ phase: 'idle' })
  const onWork = React.useCallback((phase: PetWorkPhase, cue?: PetWorkCue, wire?: PetWire) => {
    setJob(previous => previous.phase === phase && previous.cue === cue && previous.wire === wire && previous.scope === scope
      ? previous : { phase, cue, wire, scope })
  }, [scope])
  const dismiss = React.useCallback(() => { petFocus.current = false; setMeeting(undefined) }, [])
  const restore = React.useCallback((pin: PetNodePin) => {
    setMeeting(current => current && !current.pin ? { ...current, pin } : current)
  }, [])
  const release = React.useCallback(() => {
    const selection = useGenerationCanvasStore.getState().selectedNodeIds
    setMeeting(current => current && {
      ...current, pin: undefined,
      releasedSelection: selection.length === 1 && selection[0] === current.pin?.nodeId ? selection : undefined,
    })
  }, [])
  React.useLayoutEffect(() => {
    if (meeting && (!petEnabled || scope !== meeting.scope)) dismiss()
  }, [dismiss, meeting, petEnabled, scope])
  React.useLayoutEffect(() => {
    if (!collapsed || !meeting) return
    const host = meeting.actor.closest('.workbench-generation__canvas')
    host?.addEventListener(CANVAS_BLANK_CLICK_EVENT, dismiss)
    return () => host?.removeEventListener(CANVAS_BLANK_CLICK_EVENT, dismiss)
  }, [collapsed, dismiss, meeting])
  const previous = React.useRef(petEnabled)
  React.useEffect(() => {
    if (petEnabled && !previous.current) setCollapsed(true)
    if (!petEnabled) memory.current = {}
    previous.current = petEnabled
  }, [petEnabled, setCollapsed])
  const [shouldLoadPanel, setShouldLoadPanel] = React.useState(
    () => !defaultCollapsed || !collapsed || messagesLength > 0 || hasDraft,
  )

  React.useEffect(() => {
    if (shouldLoadPanel) return
    onCollapsedChange?.(collapsed)
  }, [collapsed, onCollapsedChange, shouldLoadPanel])

  React.useEffect(() => {
    if (!collapsed || messagesLength > 0 || hasDraft) {
      setShouldLoadPanel(true)
    }
  }, [collapsed, hasDraft, messagesLength])

  // On a cold start the store initially projects Hermes. The selected native
  // thread may be the only one with a question. Check hydrated history before
  // loading a panel that can start a desktop client or refresh the catalog.
  React.useEffect(() => {
    if (!petEnabled || shouldLoadPanel || !projectId || !canvasId) return
    const { mode, agent } = readCanvasAssistantPreferences(projectId, canvasId)
    if (mode !== 'native') return
    const role = canvasNativeAssistantRoleId(canvasId, agent)
    const check = () => {
      if (!isProjectConversationReady(projectId)) return
      const { messages } = getActiveThread(projectId, 'generation', Date.now(), role)
      for (let i = messages.length - 1; i >= 0 && messages[i].role !== 'user'; i--) {
        const row = messages[i]
        if (row.role === 'assistant' && row.status !== 'error' && row.status !== 'cancelled' &&
          row.canvasActivity?.some(a => a.kind === 'question' && a.status === 'done' && a.question && !a.question.answer)) {
          setShouldLoadPanel(true)
          return
        }
      }
    }
    check()
    return subscribeConversations(check)
  }, [petEnabled, shouldLoadPanel, projectId, canvasId])

  const takeFiles = React.useCallback((files: File[], actor?: HTMLButtonElement) => {
    const { mode, agent } = readCanvasAssistantPreferences(projectId, canvasId)
    const roleId = mode === 'native' ? canvasNativeAssistantRoleId(canvasId, agent) : CANVAS_ASSISTANT_ID
    const threadId = isProjectConversationReady(projectId)
      ? getActiveThreadId(projectId, 'generation', Date.now(), roleId) : undefined
    const host = actor?.closest<HTMLElement>('.workbench-generation__canvas')
    const categoryId = useWorkbenchStore.getState().activeCategoryId
    // Each project copy is uploaded once. Parse large documents one at a
    // time so a multi-file drop cannot open a whole batch of PDFs at once.
    let parsing = Promise.resolve()
    inbox.put({ files: host ? files.map(namedScriptFile) : files, roleId, threadId, onStored: host ? async (file, url) => {
      if (!isScriptCanvasFile(file)) return
      const next = parsing.then(async () => {
        const { placePetDocument } = await import('./pet/placePetDocument')
        return placePetDocument({ file, url, projectId, canvasId, host, actor, categoryId })
      })
      parsing = next.then(() => undefined, () => undefined)
      return next
    } : undefined })
  }, [inbox, projectId, canvasId])

  const openPanel = React.useCallback((files?: File[]) => {
    if (files) takeFiles(files)
    setShouldLoadPanel(true)
    setCollapsed(false)
  }, [setCollapsed, takeFiles])

  const openFromPet = React.useCallback((actor: HTMLButtonElement, pin?: PetNodePin, files?: File[]) => {
    if (files) takeFiles(files, actor)
    petFocus.current = true
    setShouldLoadPanel(true)
    setMeeting({ actor, scope, pin })
  }, [scope, takeFiles])
  const chat = petEnabled && meeting?.scope === scope ? {
    actor: meeting.actor, react, close: dismiss, release, restore, releasedSelection: meeting.releasedSelection,
    reference: meeting.pin ? { projectId, canvasId, ...meeting.pin } : undefined,
  } : undefined

  const launcher = <CanvasAssistantLauncher onOpen={openPanel} />
  const roaming = petEnabled && collapsed
  // Keep the panel mounted for in-flight turns, draft state and queue draining.
  return <AssistantFileInbox.Provider value={inbox}>
    {roaming && <React.Suspense fallback={launcher}>
      <CanvasPet key={scope} onOpen={openFromPet} onActor={setActor} phase={job.phase} cue={job.cue} chatting={!!chat} mood={mood}
        pin={chat?.reference} liveWire={job.scope === scope ? job.wire : undefined}
        projectId={projectId} canvasId={canvasId} turn={turn?.projectId === projectId && turn.canvasId === canvasId ? turn : undefined}
        draftDocument={chat && !chat.reference ? draftDocument : undefined}
        onClose={dismiss} memory={memory.current} fallback={launcher} />
    </React.Suspense>}
    {shouldLoadPanel ? (
      <React.Suspense fallback={roaming ? null : launcher}>
        <CanvasAssistantPanel key={`${projectId}:${resetAt}`} petChat={chat} petFocus={petFocus} onCollapsedChange={onCollapsedChange}
          petActor={roaming ? actor : null} onPetOpen={openFromPet} onPetWork={onWork} onScriptTurn={setTurn} onDraftDocument={setDraftDocument} />
      </React.Suspense>
    ) : !roaming && launcher}
  </AssistantFileInbox.Provider>
}
