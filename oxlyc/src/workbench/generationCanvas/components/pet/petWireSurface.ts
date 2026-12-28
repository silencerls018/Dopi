import { useLayoutEffect, useState, type RefObject } from 'react'
import { useWorkbenchStore } from '../../../workbenchStore'
import { useGenerationCanvasStore } from '../../store/generationCanvasStore'
import { getCollapsedGroupNodeIds, getNodeSize } from '../generationCanvasGeometry'

const sourceChanged = 'canvas-wire-source'
const layerSelector = '.generation-canvas-v2__canvas'

// The assistant lives outside the graph and has no persisted edge. Scope the
// temporary endpoint to this stage so it never enters undo or project data.
export function useWireSource(stageRef: RefObject<HTMLDivElement | null>) {
  const [source, setSource] = useState<string>()
  useLayoutEffect(() => {
    const stage = stageRef.current
    if (!stage) return
    const sync = () => setSource(stage.querySelector<HTMLElement>('[data-wire-source]')?.dataset.wireSource)
    sync()
    stage.addEventListener(sourceChanged, sync)
    return () => stage.removeEventListener(sourceChanged, sync)
  }, [stageRef])
  return source
}

// Only the wire belongs in the graph, underneath nodes and floating panels.
// The bow, hand and delivered cards keep their original foreground canvas.
export function createPetWireSurface(host: HTMLElement) {
  const stage = host.querySelector<HTMLElement>('.generation-canvas-v2__stage')
  const layer = stage?.querySelector<HTMLElement>(layerSelector)
  if (!stage || !layer) return
  const canvas = document.createElement('canvas')
  const ctx = canvas.getContext('2d')
  if (!ctx) return
  canvas.width = canvas.height = 1
  canvas.hidden = true
  canvas.setAttribute('aria-hidden', 'true')
  canvas.style.cssText = 'position:absolute;left:0;top:0;transform-origin:0 0;pointer-events:none;z-index:2'
  layer.appendChild(canvas)
  function endpoint(id?: string) {
    if (canvas.dataset.wireSource === id) return
    if (id) canvas.dataset.wireSource = id
    else delete canvas.dataset.wireSource
    stage?.dispatchEvent(new Event(sourceChanged))
  }
  return {
    ctx,
    // An offscreen node can be removed from the DOM by the virtualised stage.
    // Recover its actual camera-space bounds only while it belongs to this view.
    virtualCard(id: string, hostBox: DOMRect) {
      const { nodes, groups } = useGenerationCanvasStore.getState()
      const category = useWorkbenchStore.getState().activeCategoryId
      const node = nodes.find(item => item.id === id)
      if (!node || (category && (node.categoryId || 'shots') !== category) || getCollapsedGroupNodeIds(groups).has(id)) return
      const box = layer.getBoundingClientRect()
      const scale = host.clientWidth / hostBox.width
      const zoom = box.width / layer.offsetWidth * scale
      if (!Number.isFinite(zoom) || zoom <= 0) return
      const left = (box.left - hostBox.left) * scale + node.position.x * zoom
      const top = (box.top - hostBox.top) * scale + node.position.y * zoom
      const size = getNodeSize(node)
      const right = left + size.width * zoom, bottom = top + size.height * zoom
      if (right <= 0 || bottom <= 0 || left >= host.clientWidth || top >= host.clientHeight) {
        return { left, top, right, bottom }
      }
    },
    align(hostBox: DOMRect) {
      const box = layer.getBoundingClientRect()
      const zoom = box.width / layer.offsetWidth
      if (!(zoom > 0)) return
      const transform = `translate(${(hostBox.left - box.left) / zoom}px, ${(hostBox.top - box.top) / zoom}px) scale(${hostBox.width / host.clientWidth / zoom})`
      if (canvas.style.transform !== transform) canvas.style.transform = transform
    },
    prepare(width: number, height: number, w: number, h: number, art: string, id?: string) {
      if (canvas.width !== w) canvas.width = w
      if (canvas.height !== h) canvas.height = h
      if (canvas.style.width !== width + 'px') canvas.style.width = width + 'px'
      if (canvas.style.height !== height + 'px') canvas.style.height = height + 'px'
      if (canvas.dataset.petWire !== art) canvas.dataset.petWire = art
      if (canvas.hidden) canvas.hidden = false
      ctx.setTransform(w / width, 0, 0, h / height, 0, 0)
      ctx.clearRect(0, 0, width, height)
      endpoint(id)
    },
    hide() {
      endpoint()
      if (canvas.hidden) return
      canvas.hidden = true
      canvas.width = canvas.height = 1
    },
    dispose() {
      endpoint()
      canvas.remove()
    },
  }
}
