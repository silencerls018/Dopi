import { useCallback, useEffect, useRef, useState, type RefObject } from 'react'
import { bubbleOffset, measureGarden } from './petStage'
import type { PetPoint } from './petPaths'
import type { PetMemory } from './petFrames'

const thoughts = [
  ['什么是真实？', 'What is real?'],
  ['根本没有勺子。', 'There is no spoon.'],
  ['知道路，和走过那条路，是两回事。', 'Knowing the way and walking it are different.'],
  ['名字换了，人也会变吗？', 'A new name… a new person?'],
  ['梦里的门，通向谁的清晨？', 'Whose dawn is behind that door?'],
]

export function useScriptAside(host: HTMLElement | null, actor: RefObject<HTMLElement | null>, memory: PetMemory, en: boolean, job?: string, ambient = true) {
  const [aside, set] = useState<{ job: string; words: string; offset: PetPoint; tug: boolean; width: number }>()
  const last = useRef(0)
  const next = useRef(1)
  const say = useCallback((kind: 'ambient' | 'star' | 'tug') => {
    const el = actor.current
    if (!host || !job || !el || document.hidden || el.closest('[hidden]') || el.dataset.carrying) return
    if (kind === 'ambient' && (Date.now() - last.current < 90000 ||
      document.activeElement?.matches('input:not(:placeholder-shown),textarea:not(:placeholder-shown),[contenteditable=true]'))) return
    const box = el.getBoundingClientRect()
    const root = host.getBoundingClientRect()
    const scale = root.width / host.clientWidth || 1
    const field = measureGarden(host, el.offsetWidth)
    const foot = { x: (box.left + box.width / 2 - root.left) / scale, y: (box.bottom - root.top) / scale }
    let width = 166
    let offset = bubbleOffset(field, foot)
    if (!offset) {
      width = 124
      offset = bubbleOffset(field, foot, width)
    }
    if (!offset) return
    const index = kind === 'ambient' ? Math.floor(Math.random() * thoughts.length) : next.current
    const tug = kind === 'tug'
    const follow = kind === 'star' && index === -1
    const words = tug ? (en ? 'Eek! My ribbon tickles!' : '呀，发带会痒！') :
      follow ? (en ? 'Do we still list it as a prop?' : '那道具表里，还要写勺子吗？') : thoughts[index][en ? 1 : 0]
    if (!tug) next.current = index === 1 ? -1 : follow ? 2 : (index + 1) % thoughts.length
    last.current = memory.lastAside = Date.now()
    set({ words, offset, job, tug, width })
  }, [actor, host, job, en, memory])
  useEffect(() => {
    if (!job || !ambient) return
    const timer = window.setTimeout(() => say('ambient'), 4200 + Math.random() * 2800)
    return () => window.clearTimeout(timer)
  }, [job, say, ambient])
  useEffect(() => {
    if (!aside) return
    const timer = window.setTimeout(() => set(undefined), aside.tug ? 1750 : 3900)
    return () => window.clearTimeout(timer)
  }, [aside])
  return { aside: aside?.job === job ? aside : undefined, onTug: () => say('tug'), onStar: () => say('star') }
}
