import React from 'react'
import { PET_NAME } from './petWords'
import type { CanvasAssistantWire } from '../../../../../electron/shared/canvasAssistantQueue'
import { getActiveThread, listThreads } from '../../../ai/conversationThreads'
import { consumeCanvasReference, setCanvasConversationWire } from '../../../ai/conversationPersistence'
import { useGenerationCanvasStore } from '../../store/generationCanvasStore'
import { selectedCanvasAssistantRole } from '../../agent/canvasAssistantPreferences'
import { readPetHandoffEffect } from './petPreference'
import { presentPetHandoff } from './petHandoff'
import type { PetNodePin } from './petNodeReference'

export type PetMood = 'listening' | 'writing' | 'thinking' | 'happy' | 'puzzled'
export type PetConversation = {
  actor: HTMLButtonElement
  close: () => void
  react: (mood: PetMood) => void
}

export type IncomingWire = { roleId: string; threadId?: string; wire: Omit<CanvasAssistantWire, 'canvasId'> }

// The pet may still be loading, or mounting again after an expanded sidebar.
// Present once, only when this conversation has projected the exact new pin.
export function usePetMenuHandoff(projectId: string, canvasId: string, enabled: boolean,
  actor: HTMLButtonElement | null, pin?: PetNodePin) {
  const request = useGenerationCanvasStore(state => state.generationAiPetRequest)
  React.useLayoutEffect(() => {
    if (!request || useGenerationCanvasStore.getState().generationAiPetRequest !== request) return
    const clear = () => useGenerationCanvasStore.setState({ generationAiPetRequest: undefined })
    if (!enabled || request.projectId !== projectId || request.canvasId !== canvasId ||
        request.roleId !== selectedCanvasAssistantRole(projectId, canvasId)) return clear()
    const thread = getActiveThread(projectId, 'generation', Date.now(), request.roleId)
    if (thread.id !== request.threadId || !thread.canvasWires?.some(item => item.canvasId === canvasId &&
        item.referenceId === request.referenceId)) return clear()
    if (!actor?.isConnected || !pin?.petMenu || pin.referenceId !== request.referenceId) return
    clear()
    if (!presentPetHandoff(actor, pin, readPetHandoffEffect() === 'throw')) {
      // No room to display the character. Keep the same draft accessible.
      useGenerationCanvasStore.getState().setGenerationAiCollapsed(false)
    }
  }, [actor, pin, request, enabled, projectId, canvasId])
}

// The panel subscribes to conversation changes, even while the bubble is closed.
export function usePetReference({ projectId, canvasId, roleId, threadId, scope, ready, incoming, onWireAccepted }: {
  projectId: string; canvasId: string; roleId: string; threadId: string; scope: string
  ready: boolean; incoming?: IncomingWire; onWireAccepted?: () => void
}) {
  const pin = ready ? getActiveThread(projectId, 'generation', Date.now(), roleId).canvasWires?.find(item => item.canvasId === canvasId) : undefined
  React.useLayoutEffect(() => {
    if (!incoming || !ready) return
    if (incoming.roleId === roleId && (!incoming.threadId || incoming.threadId === threadId) &&
      pin?.referenceId !== incoming.wire.referenceId) {
      setCanvasConversationWire(projectId, roleId, threadId, canvasId, incoming.wire)
      return // Keep the held image mounted until the panel reports the same pin back to the pet.
    }
    onWireAccepted?.()
  }, [incoming, ready, roleId, threadId, projectId, canvasId, onWireAccepted, pin])
  const reference = pin && { projectId, ...pin }
  // A node can still be selected when its chip is removed. Suppress it for that
  // unchanged selection only, without changing the graph or other chats.
  const removed = React.useRef(new WeakMap<readonly string[], Map<string, Set<string>>>())
  const releasePin = React.useCallback((expected: CanvasAssistantWire) => {
    if (!consumeCanvasReference(projectId, roleId, threadId, expected) || canvasId !== expected.canvasId) return
    const selection = useGenerationCanvasStore.getState().selectedNodeIds
    if (!selection.includes(expected.nodeId)) return
    const scopes = removed.current.get(selection) ?? new Map<string, Set<string>>()
    scopes.set(scope, (scopes.get(scope) ?? new Set<string>()).add(expected.nodeId))
    removed.current.set(selection, scopes)
  }, [projectId, canvasId, roleId, threadId, scope])
  const prepareReferenceRelease = React.useCallback((targetCanvas: string, nodeId?: string, side?: CanvasAssistantWire['wireSide'],
    referenceId?: string) => {
    if (!nodeId) return
    const thread = listThreads(projectId, 'generation', Date.now(), roleId).find(row => row.id === threadId)
    const original = thread?.canvasWires?.find(row => row.canvasId === targetCanvas)
    if (!thread || !original || original.nodeId !== nodeId || original.wireSide !== side) return
    // A queued turn or retry may refer to an older drop of the very same node.
    if (referenceId !== original.referenceId) return
    return (replyIds: ReadonlySet<string>) => {
      // A provider can finish its text without returning a tool receipt.
      const replies = thread.messages.filter(row => replyIds.has(row.id))
      if (!replies.length || replies.some(row => row.role !== 'assistant' || row.status !== 'done' ||
        row.canvasActivity?.some(activity => activity.status !== 'done'))) return
      if (thread.canvasQueue?.some(row => row.canvasId === targetCanvas && row.pinnedNodeId === nodeId &&
        row.pinnedWireSide === side && row.pinnedReferenceId === original.referenceId)) return
      releasePin(original)
    }
  }, [projectId, roleId, threadId, releasePin])
  const selection = () => {
    const ids = useGenerationCanvasStore.getState().selectedNodeIds
    const prior = removed.current.get(ids)?.get(scope)
    return prior ? ids.filter(id => !prior.has(id)) : [...ids]
  }
  return { pin, reference, release: () => { if (pin) releasePin(pin) }, selection, prepareReferenceRelease }
}

const zh = {
  title: `我是${PET_NAME}，今天画什么？`,
  writing: '我在听，慢慢写。',
  placeholder: '说说你的想法…',
}

const en: typeof zh = {
  title: `I’m ${PET_NAME}. What shall we draw?`,
  writing: 'Take your time. I’m listening.',
  placeholder: 'What’s on your mind?',
}

export function petChatCopy(language?: string) {
  return language?.startsWith('en') ? en : zh
}

// Only an explicit click on the pet should focus the composer. If the user
// starts another action during conversation hydration, let that action win.
export function usePetComposerFocus(request: React.MutableRefObject<boolean> | undefined,
  form: React.RefObject<HTMLFormElement | null>, open: boolean, disabled: boolean) {
  React.useLayoutEffect(() => {
    if (!request?.current) return
    const cancel = () => { request.current = false }
    if (!open) return cancel()
    if (!disabled) {
      cancel()
      form.current?.querySelector('textarea')?.focus({ preventScroll: true })
      return
    }
    document.addEventListener('pointerdown', cancel, true)
    document.addEventListener('keydown', cancel, true)
    return () => {
      document.removeEventListener('pointerdown', cancel, true)
      document.removeEventListener('keydown', cancel, true)
    }
  }, [request, form, open, disabled])
}
