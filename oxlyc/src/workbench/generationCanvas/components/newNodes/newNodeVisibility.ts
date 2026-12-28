import type { CanvasViewportSource } from '../canvasViewportCommitter'
import { finishNewNodes, getNewNodeNotice, type NewNodeNotice } from '../../store/nodeCreationNotices'

export const HIGHLIGHT_MS = 4000
const STABLE_MS = 180
const COVER = '[data-canvas-orb-board], [data-expanded-node-prompt], [aria-modal="true"], dialog[open]'
const BLOCKED = '[aria-hidden="true"], [inert], [hidden], [data-media-preview-open="true"]'
const MOVING = '[data-panning], [data-dragging="true"], [data-viewport-moving="true"]'

type Rect = { left: number; top: number; width: number; height: number }

// Zooming in can make a card larger than the entire canvas. In each direction,
// compare against the part that could actually fit on the screen.
export function enoughInView(card: Rect, view: Rect): boolean {
  const maximum = Math.min(card.width, view.width) * Math.min(card.height, view.height)
  if (maximum <= 0) return false
  const width = Math.min(card.left + card.width, view.left + view.width) - Math.max(card.left, view.left)
  const height = Math.min(card.top + card.height, view.top + view.height) - Math.max(card.top, view.top)
  return width > 0 && height > 0 && width * height >= maximum / 2
}

type Item = {
  id: string
  mark: HTMLElement
  notice: NewNodeNotice
  eligibleAt?: number
  startedAt?: number
}

function pause(item: Item, now: number) {
  if (item.startedAt !== undefined) {
    item.notice.elapsed += now - item.startedAt
    item.startedAt = undefined
    item.mark.dataset.state = 'waiting'
  }
  item.eligibleAt = undefined
}

// Only mounted, newly created cards register. One deadline per canvas, no
// animation loop, no pending timeouts for cards outside the viewport.
export function createNewNodeVisibility(projectId: string, canvasId: string) {
  const items = new Map<HTMLElement, Item>()
  let host: HTMLElement | undefined
  let camera: CanvasViewportSource | undefined
  let disconnect: (() => void) | undefined
  let frames: IntersectionObserver | undefined
  let timer: number | undefined
  let motion: number | undefined
  let raf = 0

  function suspend() {
    window.clearTimeout(timer)
    cancelAnimationFrame(raf)
    raf = 0
    const now = performance.now()
    for (const item of items.values()) pause(item, now)
  }

  function refresh() {
    if (motion === undefined && !raf && host && items.size) raf = requestAnimationFrame(update)
  }

  function update() {
    raf = 0
    window.clearTimeout(timer)
    if (
      !host ||
      document.hidden ||
      !document.hasFocus() ||
      host.closest(BLOCKED) ||
      host.matches(MOVING) ||
      document.querySelector(COVER) ||
      host.querySelector('.generation-canvas-v2__nodes[data-tidying="true"]')
    ) {
      suspend()
      return
    }
    const rect = host.getBoundingClientRect()
    const left = Math.max(0, rect.left)
    const top = Math.max(0, rect.top)
    const view = {
      left,
      top,
      width: Math.min(innerWidth, rect.right) - left,
      height: Math.min(innerHeight, rect.bottom) - top,
    }
    // Read the painted card footprint, not the larger virtualized render area
    // or the optional composer. Keep DOM reads together before style writes.
    const visible = new Set<Item>()
    for (const item of items.values()) {
      const node = item.mark.parentElement
      if (node?.dataset.focusFlash === 'true' || !node?.isConnected) continue
      if (enoughInView(item.mark.getBoundingClientRect(), view)) visible.add(item)
    }
    const now = performance.now()
    const done = new Map<string, NewNodeNotice>()
    let next = Infinity
    for (const item of items.values()) {
      if (!visible.has(item)) {
        pause(item, now)
        continue
      }
      item.eligibleAt ??= now + STABLE_MS
      if (now < item.eligibleAt) {
        next = Math.min(next, item.eligibleAt)
        continue
      }
      const deadline = (item.startedAt ?? now) + HIGHLIGHT_MS - item.notice.elapsed
      if (deadline <= now) {
        done.set(item.id, item.notice)
        continue
      }
      if (item.startedAt === undefined) {
        item.startedAt = now
        item.mark.style.setProperty('--notice-elapsed', '-' + item.notice.elapsed + 'ms')
        item.mark.dataset.state = 'running'
      }
      next = Math.min(next, deadline)
    }
    if (Number.isFinite(next)) timer = window.setTimeout(refresh, Math.ceil(next - now))
    if (done.size) finishNewNodes(projectId, canvasId, done)
  }

  function observe(stage: HTMLElement, viewport: CanvasViewportSource) {
    const moved = () => {
      // The live camera can move in between React commits. Do no layout work
      // on pan/zoom frames, and wait until the new view has settled.
      if (motion === undefined) suspend()
      window.clearTimeout(motion)
      motion = window.setTimeout(() => {
        motion = undefined
        refresh()
      }, 48)
    }
    const changed = () => {
      if (
        document.hidden ||
        !document.hasFocus() ||
        stage.closest(BLOCKED) ||
        stage.matches(MOVING) ||
        document.querySelector(COVER)
      )
        suspend()
      else refresh()
    }
    const off = viewport.subscribe(moved)
    frames = new IntersectionObserver(refresh, { threshold: [0, 0.5, 1] })
    for (const el of items.keys()) frames.observe(el)
    const size = new ResizeObserver(refresh)
    size.observe(stage)
    const visibility = new MutationObserver(changed)
    visibility.observe(stage, {
      subtree: true,
      attributeFilter: ['data-panning', 'data-viewport-moving', 'data-dragging', 'data-tidying', 'data-focus-flash'],
    })
    for (let el: HTMLElement | null = stage.parentElement; el; el = el.parentElement) {
      visibility.observe(el, { attributeFilter: ['hidden', 'inert', 'aria-hidden', 'data-media-preview-open'] })
    }
    const covers = new MutationObserver((records) => {
      for (const mutation of records) {
        if (mutation.type === 'attributes') {
          changed()
          return
        }
        for (const entry of [mutation.addedNodes, mutation.removedNodes]) {
          for (const node of entry) {
            if (node instanceof Element && (node.matches(COVER) || node.querySelector(COVER))) {
              changed()
              return
            }
          }
        }
      }
    })
    covers.observe(document.body, {
      subtree: true,
      childList: true,
      attributeFilter: ['aria-modal', 'open', 'data-canvas-orb-board', 'data-expanded-node-prompt'],
    })
    window.addEventListener('blur', suspend)
    window.addEventListener('focus', changed)
    document.addEventListener('visibilitychange', changed)
    refresh()
    return () => {
      suspend()
      window.clearTimeout(motion)
      motion = undefined
      off()
      frames?.disconnect()
      frames = undefined
      visibility.disconnect()
      covers.disconnect()
      size.disconnect()
      window.removeEventListener('blur', suspend)
      window.removeEventListener('focus', changed)
      document.removeEventListener('visibilitychange', changed)
    }
  }

  function sync() {
    if (host && camera && items.size) disconnect ??= observe(host, camera)
    else {
      disconnect?.()
      disconnect = undefined
    }
  }

  return {
    attach(stage: HTMLElement, viewport: CanvasViewportSource) {
      host = stage
      camera = viewport
      sync()
      return () => {
        host = undefined
        camera = undefined
        sync()
      }
    },
    register(id: string, mark: HTMLElement) {
      const notice = getNewNodeNotice(projectId, canvasId, id)
      if (!notice) return
      const item = { id, mark, notice }
      items.set(mark, item)
      frames?.observe(mark)
      sync()
      refresh()
      return () => {
        pause(item, performance.now())
        frames?.unobserve(mark)
        items.delete(mark)
        sync()
      }
    },
  }
}
