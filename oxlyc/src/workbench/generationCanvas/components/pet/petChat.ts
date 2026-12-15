import React from 'react'
import type { PetNodeReference } from './petNodeReference'

export type PetMood = 'listening' | 'writing' | 'thinking' | 'happy' | 'puzzled'
export type PetConversation = {
  actor: HTMLButtonElement
  reference?: PetNodeReference
  releasedSelection?: readonly string[]
  close: () => void
  release: () => void
  restore: (nodeId: string) => void
  react: (mood: PetMood) => void
}

// Pins belong to unsent text in a particular chat, never to a project-wide
// selection. Reopen the same draft with its card, even after closing the bubble.
export function usePetDraftNode(chat: PetConversation | undefined, scope: string, ready: boolean, hasText: boolean) {
  const drafts = React.useRef(new Map<string, string>())
  const previousScope = React.useRef<string>()
  const id = chat?.reference?.nodeId
  const restore = chat?.restore
  React.useLayoutEffect(() => {
    if (!ready || !restore) { previousScope.current = undefined; return }
    const saved = drafts.current.get(scope)
    if (hasText && !id && previousScope.current !== scope && saved) restore(saved)
    else if (hasText && id) drafts.current.set(scope, id)
    else drafts.current.delete(scope)
    previousScope.current = scope
  }, [scope, ready, id, restore, hasText])
}

const zh = {
  title: '花浇好啦，今天画什么？',
  hint: '选一句放进输入框，改好再发。',
  writing: '我在听，慢慢写。',
  placeholder: '想画点什么，还是随便聊聊？',
  picture: ['画一张插画', '在画布上帮我生成一张插画。雨后的花圃里，一只蜗牛撑着花瓣做的小伞，清晨的光穿过水珠。'],
  shots: ['拆成三个镜头', '把「清晨，花圃里的第一朵花开了」拆成三个镜头，在画布上写好每个镜头的提示词，先不生成。'],
  tease: ['吐槽一下画布', '看看这张画布，善意吐槽一句，再给我一个具体建议。先别改动节点。'],
}

const en: typeof zh = {
  title: 'Flowers watered! What shall we draw?',
  hint: 'Pick a draft, make it yours, then send.',
  writing: 'Take your time. I’m listening.',
  placeholder: 'Want to draw something or just chat?',
  picture: ['Draw an illustration', 'Generate an illustration on the canvas. In a garden after rain, a snail carries a tiny petal umbrella. Morning light shines through the droplets.'],
  shots: ['Plan three shots', 'Break “The first flower in the garden opens at dawn” into three shots. Draft a prompt for each on the canvas. Hold off on generating images.'],
  tease: ['Roast my canvas', 'Give this canvas a playful roast and one practical suggestion. Leave my nodes as they are.'],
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
