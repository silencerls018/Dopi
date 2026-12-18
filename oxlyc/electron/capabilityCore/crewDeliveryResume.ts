import { normalizeSnapshot } from './canvasGraph'
import type { ProjectGateway } from './gateway'

/** Internal transport signal: the project stopped being writable, not a failed creative delivery. */
export class CrewDeliveryDeferred extends Error {}

type RequestRenderer = (op: string, payload: unknown, timeoutMs: number) => Promise<unknown>
type Resume = (projectId: string, gateway: ProjectGateway, isCurrent: () => boolean) => Promise<unknown>

/** Wait for this opening's hydrated renderer only. Never fall back to disk or touch retry state while waiting. */
export async function resumeCrewDeliveryWhenReady(
  projectId: string,
  isCurrent: () => boolean,
  request: RequestRenderer,
  resume: Resume,
  options: { readinessAttempts?: number; pollMs?: number } = {},
): Promise<void> {
  const assertCurrent = () => {
    if (!isCurrent()) throw new CrewDeliveryDeferred('项目已切换，等待再次打开后恢复交付')
  }
  const readDoc: ProjectGateway['readDoc'] = async () => {
    assertCurrent()
    let raw: unknown
    try {
      raw = await request('canvas.read-doc', { projectId, requireReady: true }, 500)
    } catch {
      throw new CrewDeliveryDeferred('项目画布尚未就绪，稍后恢复交付')
    }
    assertCurrent()
    const reply = raw && typeof raw === 'object' ? raw as Record<string, unknown> : {}
    if (reply.capabilityProjectId !== projectId || typeof reply.capabilityCanvasId !== 'string' || !reply.capabilityCanvasId.trim()) {
      throw new CrewDeliveryDeferred('项目画布尚未就绪，稍后恢复交付')
    }
    return normalizeSnapshot(reply)
  }
  // At most 24 short probes (~18 seconds including timeouts), with no global project scan.
  for (let attempt = 0; attempt < (options.readinessAttempts ?? 24); attempt++) {
    if (!isCurrent()) return
    try { await readDoc() } catch {
      if (!isCurrent() || attempt + 1 >= (options.readinessAttempts ?? 24)) return
      await new Promise(resolve => setTimeout(resolve, options.pollMs ?? 250))
      continue
    }
    const gateway: ProjectGateway = {
      readDoc,
      async apply(snapshot, expected, _id, autoPlaceIds) {
        assertCurrent()
        try {
          await request('canvas.apply', { projectId, snapshot, expected, autoPlaceIds, requireReady: true }, 15_000)
        } catch (error) {
          assertCurrent()
          if (error instanceof Error && error.message === 'CREW_CANVAS_NOT_READY') {
            throw new CrewDeliveryDeferred('项目画布尚未就绪，稍后恢复交付')
          }
          throw error // A lost apply reply still uses normal bounded, idempotent delivery recovery.
        }
        assertCurrent()
      },
      async confirmPlan() { assertCurrent(); return true },
      async confirmSpend() { return null },
    }
    if (isCurrent()) await resume(projectId, gateway, isCurrent)
    return
  }
}
