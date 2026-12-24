import type { CanvasSnapshot, ConnectionSpec } from './canvasGraph'
import { requestRenderer } from './rendererBridge'

/** The same registry that validates a manual wire owns dynamic model profiles.
 * Pass the endpoints of the actual baseline, never the active project's nodes. */
export async function checkProjectConnections(snapshot: CanvasSnapshot, connections: ConnectionSpec[]) {
  const ids = new Set(connections.flatMap(connection => [connection.source, connection.target]))
  const nodes = snapshot.nodes.filter(node => ids.has(node.id)).map(({ id, kind, meta, result }) => ({
    id, kind, meta, ...(result && typeof result === 'object' && 'type' in result ? { result: { type: result.type } } : {}),
  }))
  const errors = await requestRenderer('canvas.check-connections', {
    nodes, connections: connections.map(({ source, target, mode }) => ({ source, target, mode })),
  }, 10000)
  if (!Array.isArray(errors) || errors.length !== connections.length ||
    connections.some((_, i) => errors[i] !== null && (typeof errors[i] !== 'string' || !errors[i].trim())))
    throw new Error('未能核对连线能力，请重新读取目标节点后重试。本次未连线。')
  return errors as (string | null)[]
}
