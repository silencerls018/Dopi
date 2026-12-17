import React from 'react'
import { PET_NAME } from './petWords'
import type { PetNodePin, PetNodeReference } from './petNodeReference'

export type PetMood = 'listening' | 'writing' | 'thinking' | 'happy' | 'puzzled'
export type PetConversation = {
  actor: HTMLButtonElement
  reference?: PetNodeReference
  releasedSelection?: readonly string[]
  close: () => void
  release: () => void
  restore: (pin: PetNodePin) => void
  react: (mood: PetMood) => void
}

// Pins belong to unsent text in a particular chat, never to a project-wide
// selection. Reopen the same draft with its card, even after closing the bubble.
export function usePetDraftNode(chat: PetConversation | undefined, scope: string, ready: boolean, hasText: boolean) {
  const drafts = React.useRef(new Map<string, PetNodePin>())
  const previousScope = React.useRef<string>()
  const id = chat?.reference?.nodeId
  const wireSide = chat?.reference?.wireSide
  const restore = chat?.restore
  React.useLayoutEffect(() => {
    if (!ready || !restore) { previousScope.current = undefined; return }
    const saved = drafts.current.get(scope)
    if (hasText && !id && previousScope.current !== scope && saved) restore(saved)
    else if (hasText && id) drafts.current.set(scope, { nodeId: id, wireSide })
    else drafts.current.delete(scope)
    previousScope.current = scope
  }, [scope, ready, id, wireSide, restore, hasText])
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
  form: React.RefObject<HTMLFormElement>, open: boolean, disabled: boolean) {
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
