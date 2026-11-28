import { getDesktopActiveProjectId } from '../../desktop/activeProject'
import { canvasInteractionBusy } from '../generationCanvas/components/canvasInteractionQuiet'

let projectSwitches = 0
export function isCreationProjectSwitching(): boolean { return projectSwitches > 0 }
export function beginCreationProjectSwitch(): () => void {
  projectSwitches += 1
  return () => { projectSwitches -= 1 }
}
export function isCreationProjectReady(projectId: string): boolean {
  return projectSwitches === 0 && getDesktopActiveProjectId() === projectId
}

/** A buffer belongs to one request, never to the currently visible panel. */
export function createTurnStreamBuffer() {
  let timer: ReturnType<typeof setTimeout> | undefined
  let pending: (() => void) | undefined
  const flush = () => {
    if (canvasInteractionBusy()) { timer = setTimeout(flush, 200); return }
    timer = undefined
    const latest = pending
    pending = undefined
    latest?.()
  }
  return {
    push(run: () => void) {
      pending = run
      timer ??= setTimeout(flush, 32)
    },
    cancel() { clearTimeout(timer); timer = undefined; pending = undefined },
  }
}

/** UI-owned canvas tools wait for their original project instead of writing into a different one. */
export async function waitForCreationProject(projectId: string, isCurrent: () => boolean): Promise<void> {
  while (!isCreationProjectReady(projectId)) {
    if (!isCurrent()) throw new Error('操作已停止')
    await new Promise((resolve) => setTimeout(resolve, 250))
  }
  if (!isCurrent()) throw new Error('操作已停止')
}
