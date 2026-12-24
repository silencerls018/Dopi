import { useCanvasAssistantTurn } from '../../agent/canvasAssistantTurn'
import type { GenerationCanvasNode } from '../../model/generationCanvasTypes'
import { useGenerationCanvasStore } from '../../store/generationCanvasStore'
import { useProjectCanvasStore } from '../../../project/projectCanvasStore'
import { petResults, visiblePetResults } from './petResults'
import { moving } from './petStage'

type Reaction = 'done' | 'error'
export type PetSceneState = 'hidden' | 'moving' | 'ready'

export function assistantThinking() {
  const scene = useProjectCanvasStore.getState()
  for (const { turn } of useCanvasAssistantTurn.getState().connections.values()) {
    if (turn.projectId === scene.projectId && turn.canvasId === scene.activeCanvasId) return true
  }
  return false
}

export function watchPetScene(host: HTMLElement, refresh: (state: PetSceneState) => void, gripping: () => boolean,
  react: (event: Reaction, node: GenerationCanvasNode, age: number) => boolean | void) {
  let timer = 0, previous: PetSceneState | undefined
  let notification = 0
  const pending = new Map<string, GenerationCanvasNode>()
  const clearPending = () => {
    window.clearTimeout(notification)
    notification = 0
    pending.clear()
  }
  const measure = () => {
    window.clearTimeout(timer)
    timer = 0
    const stage = host.querySelector('.generation-canvas-v2__stage')
    const state = document.hidden || !host.clientWidth || !host.clientHeight ? 'hidden'
      : stage?.matches(moving) ? 'moving' : 'ready'
    if (state === 'hidden') clearPending()
    if (state !== previous || state === 'ready') refresh(state)
    previous = state
  }
  const schedule = () => {
    if (!timer) timer = window.setTimeout(() => { timer = 0; measure() }, 90)
  }
  // Track only the floating surfaces. Streaming text and sprite transforms
  // should never cause a full scan of the board on each render.
  const panels = new MutationObserver(schedule)
  const panelResize = new ResizeObserver(schedule)
  const observePanels = () => {
    panels.disconnect()
    panelResize.disconnect()
    for (const panel of host.querySelectorAll(':scope > [data-pet-chat], :scope > [data-pet-reply]')) {
      panels.observe(panel, { attributeFilter: ['style'] })
      panelResize.observe(panel)
    }
  }
  observePanels()
  const changes = new MutationObserver(records => {
    let motion = false
    for (const r of records) {
      const target = r.target
      if (!(target instanceof Element) || target.closest('[data-pet-layer]')) continue
      if (target === host && r.type === 'childList') observePanels()
      if (target.matches('.generation-canvas-v2__stage') && r.type === 'attributes') {
        motion = true
      } else if (r.attributeName === 'data-selected' || target.matches('.generation-canvas-v2__nodes, .generation-canvas-v2__main, .generation-canvas-v2__stage, .generation-canvas-v2__canvas, .workbench-generation__canvas') ||
        (r.type === 'childList' && [...r.addedNodes, ...r.removedNodes].some(el => el instanceof Element &&
          el.matches('[data-node-id], [data-inline-composer], [data-node-floating-toolbar], [data-expanded-node-prompt], .canvas-category-manager')))) {
        schedule()
      }
    }
    if (motion) measure()
  })
  changes.observe(host, { childList: true, subtree: true, attributes: true, attributeFilter: [
    'data-panning', 'data-space-pan', 'data-viewport-moving', 'data-connecting', 'data-dragging',
    'data-selected', 'data-viewport-ready',
  ] })
  const resize = new ResizeObserver(measure)
  resize.observe(host)
  document.addEventListener('visibilitychange', measure)
  measure()
  // Let previews settle, then revalidate run/result identity at delivery.
  // Keep one short batch through a pan or pointer hold, never a replay queue.
  const announce = (results: GenerationCanvasNode[]) => {
    if (!results.length || previous === 'hidden') return
    for (const node of results) pending.set(node.id, node)
    if (notification) return
    const { projectId, activeCanvasId } = useProjectCanvasStore.getState()
    // A long bite may outlast the normal delivery window. Keep just the
    // current batch, skip layout reads while chewing, and revalidate after.
    const started = Date.now()
    let expires = started + 10000
    let waitedForBite = false
    let missedPaints = 0
    const deliver = () => {
      const scene = useProjectCanvasStore.getState()
      if (Date.now() >= expires || document.hidden || scene.projectId !== projectId || scene.activeCanvasId !== activeCanvasId) {
        clearPending()
        return
      }
      if (gripping()) {
        if (!waitedForBite) {
          waitedForBite = true
          // A complete four-course visit plus the nine-bite finale can
          // take 23s. Allow a few extra delivery ticks for a busy frame.
          expires = Date.now() + 30000
        }
      } else if (previous === 'ready') {
        const viewport = host.getBoundingClientRect()
        const visible = visiblePetResults(pending, useGenerationCanvasStore.getState().nodes, id => {
          const r = host.querySelector(`.generation-canvas-v2-node[data-node-id="${CSS.escape(id)}"]`)?.getBoundingClientRect()
          return !!r && r.width > 0 && r.height > 0 && r.left < viewport.right && r.right > viewport.left &&
            r.top < viewport.bottom && r.bottom > viewport.top
        })
        const node = visible.next().value
        // Bound retries for stale jobs or cards that never mount. Only a
        // visible result delayed by user activity needs the longer grace.
        if (node) {
          missedPaints = 0
          if (react(node.status === 'success' ? 'done' : 'error', node, Date.now() - started) !== false) return clearPending()
        } else if (++missedPaints >= 3) return clearPending()
      }
      notification = window.setTimeout(deliver, 350)
    }
    notification = window.setTimeout(deliver, 380)
  }
  const unsubscribeCanvas = useGenerationCanvasStore.subscribe((state, previous) => {
    if (!document.hidden) announce(petResults(state, previous))
  })
  return () => {
    panels.disconnect()
    panelResize.disconnect()
    changes.disconnect()
    resize.disconnect()
    window.clearTimeout(timer)
    document.removeEventListener('visibilitychange', measure)
    clearPending()
    unsubscribeCanvas()
  }
}
