export type PetNodeReference = { projectId: string; canvasId: string; nodeId: string }

/**
 * The node in her hands is the explicit selection for this draft. Keep the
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
