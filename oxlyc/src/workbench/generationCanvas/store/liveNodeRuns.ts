import { create } from 'zustand'
import type { GenerationCanvasScope } from '../../../../electron/shared/canvasGenerationDelivery'
import { getDesktopBridge } from '../../../desktop/bridge'

export const useLiveRuns = create<{ local: ReadonlyMap<string, GenerationCanvasScope>; desktop: readonly GenerationCanvasScope[] }>(
  () => ({ local: new Map(), desktop: [] }),
)

export const liveNodeRuns = {
  has: (runId: string) => useLiveRuns.getState().local.has(runId),
  add(runId: string, { projectId, canvasId }: GenerationCanvasScope, mediaKind?: GenerationCanvasScope['mediaKind']) {
    useLiveRuns.setState(({ local }) => ({ local: new Map(local).set(runId, { projectId, canvasId, mediaKind }) }))
  },
  delete(runId: string) {
    const local = new Map(useLiveRuns.getState().local)
    if (local.delete(runId)) useLiveRuns.setState({ local })
  },
}

export function subscribeDesktopGenerationActivity() {
  return getDesktopBridge()?.capability?.onGenerationActivity?.(desktop => useLiveRuns.setState({ desktop }))
}

export function useCanvasHasLiveRun(projectId: string, canvasId: string): boolean {
  return useLiveRuns(({ local, desktop }) => {
    for (const owner of local.values()) {
      if (owner.projectId === projectId && owner.canvasId === canvasId) return true
    }
    return desktop.some(owner => owner.projectId === projectId && owner.canvasId === canvasId)
  })
}
