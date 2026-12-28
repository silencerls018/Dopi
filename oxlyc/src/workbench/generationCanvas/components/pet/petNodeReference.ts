import type { ConnectionAnchorSide } from '../../store/canvasStoreTypes'

/** Only a wire has a port. A plain pin is a card handed to the pet. */
export type PetNodePin = { nodeId: string; wireSide?: ConnectionAnchorSide; referenceId?: string; petMenu?: true }
export type PetWire = Required<Pick<PetNodePin, 'nodeId' | 'wireSide'>>
export type PetNodeReference = PetNodePin & { projectId: string; canvasId: string }

/**
 * The referenced node is the explicit selection for this draft. Keep the
 * graph selection untouched. Fail closed if a tab changed or the node vanished.
 */
export function petNodeSelection(
  reference: PetNodeReference | null | undefined,
  scope: Pick<PetNodeReference, 'projectId' | 'canvasId'>,
  canvas: { nodes: readonly { id: string }[]; selectedNodeIds: readonly string[] },
): string[] | null {
  if (!reference) return [...canvas.selectedNodeIds]
  if (!reference.projectId || !reference.canvasId || !reference.nodeId ||
    reference.projectId !== scope.projectId || reference.canvasId !== scope.canvasId ||
    !canvas.nodes.some(node => node.id === reference.nodeId)) return null
  return [reference.nodeId]
}
