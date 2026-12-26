export const edgeModes = ['reference', 'first_frame', 'last_frame', 'style_ref', 'character_ref', 'composition_ref'] as const

export function isCanvasEdgeMode(value: unknown): value is typeof edgeModes[number] {
  return edgeModes.some(mode => mode === value)
}

/** Canvas edge identity stays stable when the edge is relabelled. */
export function createEdgeId(source: string, target: string, order = 0): string {
  return "edge-" + encodeURIComponent(source) + "::" + encodeURIComponent(target) + "::" + order;
}

export function nextEdgeOrderForTarget(edges: readonly { target: string; order?: number }[], target: string): number {
  const incoming = edges.filter((edge) => edge.target === target);
  const maxOrder = incoming.reduce(
    (max, edge) => (typeof edge.order === "number" && Number.isFinite(edge.order) ? Math.max(max, edge.order) : max),
    -1,
  );
  return Math.max(incoming.length, maxOrder + 1);
}
