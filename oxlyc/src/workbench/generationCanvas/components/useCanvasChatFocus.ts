import React from 'react'
import { create } from 'zustand'
import type { CanvasChatReference } from '../../../../electron/shared/canvasChat'
import { getDesktopActiveProjectId } from '../../../desktop/activeProject'
import { toast } from '../../../ui/toast'
import { useProjectCanvasStore } from '../../project/projectCanvasStore'
import { useWorkbenchStore } from '../../workbenchStore'
import { useGenerationCanvasStore } from '../store/generationCanvasStore'
import { collapsedGroupsForReference, FOCUS_CANVAS_CHAT_REFERENCE_EVENT, LEGACY_FOCUS_GENERATION_NODE_EVENT,
  resolveCanvasChatReference, type CanvasChatScope } from '../agent/canvasChatReferences'
import { centerNodeOffset, clampNumber, getSelectedBounds } from './generationCanvasGeometry'
import { CANVAS_MIN_ZOOM } from './canvasDoubleClickViewport'

type PendingFocus = { reference: CanvasChatReference; legacy: boolean }
// Switching scenes remounts GenerationCanvas. Hand the click to the destination instance.
const useFocusAfterSwitch = create<{ reference: CanvasChatReference | null }>(() => ({ reference: null }))
export const requestCanvasChatFocusAfterSwitch = (reference: CanvasChatReference) => useFocusAfterSwitch.setState({ reference })
const currentScope = (): CanvasChatScope => ({
  projectId: getDesktopActiveProjectId() || useProjectCanvasStore.getState().projectId,
  canvasId: useProjectCanvasStore.getState().activeCanvasId,
})
export function useCanvasChatFocus({ activeCategoryId, stageSizeRef, zoomRef, animateViewportTo, categoryViewports, viewportReady = true }: {
  activeCategoryId: string | null
  stageSizeRef: React.MutableRefObject<{ width: number; height: number }>
  zoomRef: React.MutableRefObject<number>
  animateViewportTo: (zoom: number, offset: { x: number; y: number }, duration?: number) => void
  categoryViewports?: Readonly<Record<string, { zoom: number } | undefined>>
  viewportReady?: boolean
}): ReadonlySet<string> {
  const nodes = useGenerationCanvasStore(state => state.nodes)
  const groups = useGenerationCanvasStore(state => state.groups)
  const canvasId = useProjectCanvasStore(state => state.activeCanvasId)
  const projectId = useProjectCanvasStore(state => state.projectId)
  const [mountedScope] = React.useState(currentScope)
  const afterSwitch = useFocusAfterSwitch(state => state.reference)
  const [pending, setPending] = React.useState<PendingFocus | null>(null)
  const [flashing, setFlashing] = React.useState<ReadonlySet<string>>(() => new Set())
  const timer = React.useRef<ReturnType<typeof setTimeout> | null>(null)
  React.useEffect(() => {
    const handle = (event: Event) => {
      const detail = (event as CustomEvent).detail as Record<string, unknown> | undefined
      if (!detail || typeof detail !== 'object') return
      const legacy = event.type === LEGACY_FOCUS_GENERATION_NODE_EVENT
      const scope = currentScope()
      let reference: CanvasChatReference
      if (legacy) {
        if (typeof detail.nodeId !== 'string' || !detail.nodeId) return
        reference = { kind: 'node', id: detail.nodeId, ...scope }
      } else {
        if (!['node', 'group'].includes(String(detail.kind)) || ![detail.id, detail.projectId, detail.canvasId].every(value => typeof value === 'string' && value)) return
        reference = detail as CanvasChatReference
      }
      const store = useGenerationCanvasStore.getState()
      const target = resolveCanvasChatReference(reference, scope, store.nodes, store.groups)
      if (target.unavailable) { toast(target.unavailable, 'warning'); return }
      collapsedGroupsForReference(target, store.groups).forEach(id => store.setGroupCollapsed(id, false))
      store.selectNodes(target.nodeIds)
      useWorkbenchStore.getState().setActiveCategoryId(target.categoryId || 'shots')
      setPending({ reference, legacy })
    }
    window.addEventListener(FOCUS_CANVAS_CHAT_REFERENCE_EVENT, handle)
    window.addEventListener(LEGACY_FOCUS_GENERATION_NODE_EVENT, handle)
    return () => {
      window.removeEventListener(FOCUS_CANVAS_CHAT_REFERENCE_EVENT, handle)
      window.removeEventListener(LEGACY_FOCUS_GENERATION_NODE_EVENT, handle)
      if (timer.current) clearTimeout(timer.current)
    }
  }, [])
  React.useEffect(() => {
    if (!afterSwitch || useFocusAfterSwitch.getState().reference !== afterSwitch) return
    const live = currentScope()
    if (live.projectId === afterSwitch.projectId && live.canvasId === afterSwitch.canvasId) {
      if (mountedScope.projectId !== live.projectId || mountedScope.canvasId !== live.canvasId) return
      window.dispatchEvent(new CustomEvent(FOCUS_CANVAS_CHAT_REFERENCE_EVENT, { detail: afterSwitch }))
    }
    useFocusAfterSwitch.setState({ reference: null })
  }, [afterSwitch, mountedScope, canvasId, projectId])
  React.useEffect(() => {
    if (!pending) return
    const target = resolveCanvasChatReference(pending.reference, currentScope(), nodes, groups)
    if (target.unavailable) { setPending(null); return }
    if (target.categoryId !== activeCategoryId || !viewportReady) return
    const stage = stageSizeRef.current
    if (!stage.width || !stage.height) { setPending(null); return }
    if (pending.legacy && target.node) {
      const zoom = categoryViewports?.[target.categoryId || 'shots']?.zoom || zoomRef.current || 1
      animateViewportTo(zoom, centerNodeOffset(target.node, stage, zoom), 220)
    } else {
      const bounds = getSelectedBounds(nodes, target.nodeIds)
      if (!bounds) { setPending(null); return }
      const padding = target.group ? 96 : 64
      const zoom = clampNumber(Math.min((stage.width - padding) / Math.max(1, bounds.width),
        (stage.height - padding) / Math.max(1, bounds.height), target.group ? 1 : Math.max(1, zoomRef.current)), CANVAS_MIN_ZOOM, 2)
      animateViewportTo(zoom, { x: stage.width / 2 - (bounds.minX + bounds.width / 2) * zoom,
        y: stage.height / 2 - (bounds.minY + bounds.height / 2) * zoom }, 260)
    }
    setPending(null)
    setFlashing(new Set(target.nodeIds))
    if (timer.current) clearTimeout(timer.current)
    timer.current = setTimeout(() => { setFlashing(new Set()); timer.current = null }, 1400)
  }, [pending, activeCategoryId, nodes, groups, projectId, canvasId, stageSizeRef, zoomRef, animateViewportTo, categoryViewports, viewportReady])
  return flashing
}
