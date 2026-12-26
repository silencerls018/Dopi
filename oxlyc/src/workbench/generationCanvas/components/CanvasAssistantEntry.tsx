import React from 'react'
import { useTranslation } from 'react-i18next'
import { OxlycAILabel } from '../../../design/identity'
import { WorkbenchButton } from '../../../design/workbenchActions'
import { cn } from '../../../utils/cn'
import { useGenerationCanvasStore } from '../store/generationCanvasStore'
import { isScriptCanvasFile, namedScriptFile } from '../model/scriptDocument'
import { buildNativeCanvasChatAttachment } from '../model/canvasChatAttachment'
import { getDesktopActiveProjectId, subscribeDesktopActiveProjectIdChange } from '../../../desktop/activeProject'
import { useProjectTaskHistoryState } from '../../project/projectTaskHistoryState'
import { useCanvasPetEnabled } from './pet/petPreference'
import { AssistantFileInbox, assistantFileDropHandlers, createAssistantFileInbox } from './pet/assistantFileDrop'
import { CANVAS_BLANK_CLICK_EVENT } from './canvasPointerGestureModel'
import type { PetMemory } from './pet/petLife'
import type { IncomingWire, PetMood } from './pet/petChat'
import type { PetNodePin } from './pet/petNodeReference'
import type { PetScriptTurn } from './pet/petScriptTurn'
import { petQuestions, type PetWorkCue, type PetWorkPhase } from './pet/petWork'
import { pendingShotModelQuestion } from '../agent/pendingShotModelQuestion'
import { useProjectCanvasStore } from '../../project/projectCanvasStore'
import { useWorkbenchStore } from '../../workbenchStore'
import { CANVAS_ASSISTANT_ID, canvasNativeAssistantRoleId } from '../../../../electron/shared/canvasAssistant'
import { isProjectConversationReady, subscribeConversations } from '../../ai/conversationPersistence'
import { getActiveThread } from '../../ai/conversationThreads'
import { canvasAssistantPreferenceKey, readCanvasAssistantPreferences } from '../agent/canvasAssistantPreferences'

const CanvasAssistantPanel = React.lazy(() => import('./CanvasAssistantPanel'))
const CanvasPet = React.lazy(() => import('./pet/CanvasPet'))

type CanvasAssistantEntryProps = {
  defaultCollapsed?: boolean
  onCollapsedChange?: (collapsed: boolean) => void
}

function selectedRole(projectId: string, canvasId: string) {
  const { mode, agent } = readCanvasAssistantPreferences(projectId, canvasId)
  return mode === 'hermes' ? CANVAS_ASSISTANT_ID : canvasNativeAssistantRoleId(canvasId, mode === 'direct' ? 'dopi' : agent)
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
    actor: HTMLButtonElement; scope: string
  }>()
  const [mood, react] = React.useState<PetMood>('listening')
  const [actor, setActor] = React.useState<HTMLButtonElement | null>(null)
  const [turn, setTurn] = React.useState<PetScriptTurn>()
  const [draftDocument, setDraftDocument] = React.useState<string>()
  const [incoming, setIncoming] = React.useState<IncomingWire & { scope: string }>()
  const accepted = React.useCallback(() => setIncoming(undefined), [])
  const [job, setJob] = React.useState<{ phase: PetWorkPhase; cue?: PetWorkCue; pin?: PetNodePin; scope?: string }>({ phase: 'idle' })
  const onWork = React.useCallback((phase: PetWorkPhase, cue?: PetWorkCue, pin?: PetNodePin) => {
    setJob(previous => previous.phase === phase && previous.cue === cue && previous.pin === pin && previous.scope === scope
      ? previous : { phase, cue, pin, scope })
  }, [scope])
  const dismiss = React.useCallback(() => { petFocus.current = false; setMeeting(undefined) }, [])
  React.useLayoutEffect(() => {
    if (meeting && (!petEnabled || scope !== meeting.scope)) dismiss()
    if (incoming && (!petEnabled || scope !== incoming.scope)) setIncoming(undefined)
  }, [dismiss, meeting, incoming, petEnabled, scope])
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
    const role = selectedRole(projectId, canvasId)
    const check = () => {
      if (!isProjectConversationReady(projectId)) return
      const { messages, canvasWires } = getActiveThread(projectId, 'generation', Date.now(), role)
      // Restore the ribbon without starting a model client or opening the composer.
      onWork('idle', undefined, canvasWires?.find(item => item.canvasId === canvasId))
      const native = role !== CANVAS_ASSISTANT_ID
      let lastUser = messages.length - 1
      while (lastUser >= 0 && messages[lastUser].role !== 'user') lastUser--
      if (petQuestions(messages, lastUser, canvasId, native).length ||
          pendingShotModelQuestion(messages, canvasId, native, projectId)) setShouldLoadPanel(true)
    }
    check()
    return subscribeConversations(check)
  }, [petEnabled, shouldLoadPanel, projectId, canvasId, onWork])

  const takeFiles = React.useCallback((files: File[], actor?: HTMLButtonElement) => {
    const roleId = selectedRole(projectId, canvasId)
    const threadId = isProjectConversationReady(projectId)
      ? getActiveThread(projectId, 'generation', Date.now(), roleId).id : undefined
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
    let receipt: { extraFor: string } | false | undefined
    if (files) takeFiles(files, actor)
    if (pin) {
      const roleId = selectedRole(projectId, canvasId)
      const thread = isProjectConversationReady(projectId) ? getActiveThread(projectId, 'generation', Date.now(), roleId) : undefined
      const wire = thread?.canvasWires?.find(item => item.canvasId === canvasId && item.wireSide)
      if (wire && !pin.wireSide) {
        // A whole card handed to a linked pet is an extra one-shot attachment.
        const canvas = useGenerationCanvasStore.getState()
        const node = canvas.nodes.find(item => item.id === pin.nodeId)
        const extra = node && node.id !== wire.nodeId && buildNativeCanvasChatAttachment(node, { projectId, canvasId })
        receipt = extra && thread ? { extraFor: wire.nodeId } : false
        if (extra && thread) canvas.setGenerationAiQueuedAttachment({ ...extra,
          draftScope: JSON.stringify([canvasAssistantPreferenceKey(projectId, canvasId) + ':' + roleId, thread.id]) })
      } else {
        // A fresh drop, including a reconnection, must survive a late reply to a previous request.
        setIncoming({ scope, roleId, threadId: thread?.id, wire: { ...pin, referenceId: crypto.randomUUID() } })
      }
    }
    petFocus.current = true
    setShouldLoadPanel(true)
    setMeeting({ actor, scope })
    return receipt
  }, [scope, takeFiles, projectId, canvasId])
  const chat = petEnabled && meeting?.scope === scope ? {
    actor: meeting.actor, react, close: dismiss,
  } : undefined

  const launcher = <CanvasAssistantLauncher onOpen={openPanel} />
  // A pending decision belongs to the character even beside the full sidebar.
  const roaming = petEnabled && (collapsed || (job.scope === scope && job.phase === 'waiting'))
  const pin = incoming?.scope === scope ? incoming.wire : job.scope === scope ? job.pin : undefined
  // Keep the panel mounted for in-flight turns, draft state and queue draining.
  return <AssistantFileInbox.Provider value={inbox}>
    {roaming && <React.Suspense fallback={collapsed ? launcher : null}>
      <CanvasPet key={scope} onOpen={openFromPet} onActor={setActor} phase={job.phase} cue={job.cue} chatting={!!chat} mood={mood}
        pin={chat || pin?.wireSide ? pin : undefined}
        projectId={projectId} canvasId={canvasId} turn={turn?.projectId === projectId && turn.canvasId === canvasId ? turn : undefined}
        draftDocument={chat && !pin ? draftDocument : undefined}
        onClose={dismiss} memory={memory.current} fallback={collapsed ? launcher : null} />
    </React.Suspense>}
    {shouldLoadPanel ? (
      <React.Suspense fallback={roaming ? null : launcher}>
        <CanvasAssistantPanel key={`${projectId}:${resetAt}`} petChat={chat} petFocus={petFocus} onCollapsedChange={onCollapsedChange}
          incoming={incoming?.scope === scope ? incoming : undefined} onWireAccepted={accepted}
          petActor={roaming ? actor : null} onPetOpen={openFromPet} onPetWork={onWork} onScriptTurn={setTurn} onDraftDocument={setDraftDocument} />
      </React.Suspense>
    ) : !roaming && launcher}
  </AssistantFileInbox.Provider>
}
