import { createEdgeId, nextEdgeOrderForTarget } from "./canvasEdgeOrder";
import { isDeferredShotDrawing } from "./shotBlockingDeferredSync";
import { explicitShotDiagramReferences, selectedShotBlockingLink } from "./shotBlockingMentions";
import {
  hasAssignedShotBlockingReferences,
  isBoundShotBlockingImage,
  shotBlockingLinksForCanvas,
  type ShotBlockingLink,
} from "./shotBlockingLinks";

export type ShotDiagramNode = {
  id: string;
  kind: string;
  title?: string;
  prompt?: string;
  locked?: boolean;
  meta?: Record<string, unknown>;
  result?: unknown;
  history?: unknown;
  references?: unknown;
};
export type ShotDiagramEdge = {
  id: string;
  source: string;
  target: string;
  mode?: string;
  order?: number;
  viaPromptReference?: boolean;
};
export const isOrdinaryImageEdge = (edge: ShotDiagramEdge) =>
  !edge.mode || edge.mode === "character_ref" || edge.mode === "reference";

export function shotDiagramSources(nodes: readonly ShotDiagramNode[]) {
  const diagrams = nodes.filter(
    (node) =>
      isBoundShotBlockingImage(node) ||
      (node.kind === "image" &&
        !!node.meta?.sceneBlockingSceneId &&
        ["A", "B"].includes(String(node.meta.sceneBlockingSlot)) &&
        !node.meta.projectReferenceProxy &&
        !node.meta.classificationMirrorOf),
  );
  const sourcesByUrl = new Map<string, Set<string>>();
  const diagramIds = new Set(diagrams.map((node) => node.id));
  const remember = (url: string, id: string) => {
    const sources = sourcesByUrl.get(url) ?? new Set<string>();
    sources.add(id);
    sourcesByUrl.set(url, sources);
  };
  for (const node of diagrams) {
    for (const item of [node.result, ...(Array.isArray(node.history) ? node.history : [])]) {
      const result = item as { type?: string; url?: string } | undefined;
      if (result?.type !== "image" || !result.url) continue;
      remember(result.url, node.id);
    }
    const base = node.meta?.blockingBaseImageNodeId;
    if (
      typeof base === "string" &&
      diagramIds.has(base) &&
      node.meta?.blockingBaseResultId &&
      Array.isArray(node.references) &&
      typeof node.references[0] === "string"
    )
      remember(node.references[0], base);
  }
  return { diagrams, sourcesByUrl };
}

export function resolveShotDiagramSource(
  candidates: ReadonlySet<string>,
  link: ShotBlockingLink | undefined,
  edges: readonly ShotDiagramEdge[],
  target: string,
  role?: string,
) {
  // Several diagram cards can reuse one physical file. Only attribute that file to an identifiable source.
  const endpoint = role === "end" ? link?.endImageId : role === "moment" ? link?.momentImageId : link?.startImageId;
  return (
    [endpoint, link?.startImageId, link?.endImageId, link?.momentImageId].find((id) => !!id && candidates.has(id)) ??
    edges.find((edge) => edge.target === target && isOrdinaryImageEdge(edge) && candidates.has(edge.source))?.source ??
    (candidates.size === 1 ? [...candidates][0] : undefined)
  );
}

/** Turn authored diagram references into the same ordered image edges the canvas uses for other assets. */
export function materializeShotBlockingEdges<N extends ShotDiagramNode, E extends ShotDiagramEdge>(
  nodes: N[],
  edges: E[],
  targets?: ReadonlySet<string>,
) {
  if (targets?.size === 0) return { nodes, edges };
  const { diagrams, sourcesByUrl } = shotDiagramSources(nodes);
  if (!diagrams.length && !edges.some((edge) => edge.viaPromptReference)) return { nodes, edges };
  const diagramUrls = new Set(sourcesByUrl.keys());
  const links = new Map(shotBlockingLinksForCanvas(nodes).map((link) => [link.videoId, link]));
  const byId = new Map(nodes.map((node) => [node.id, node]));
  const owned = new Map(diagrams.filter(isBoundShotBlockingImage).map((node) => [node.meta?.blockingForVideoNodeId, node]));
  type ImageEdge = {
    id: string;
    source: string;
    target: string;
    mode: "character_ref";
    order: number;
    viaPromptReference: true;
  };
  let nextEdges: (E | ImageEdge)[] = edges;
  let nextNodes = nodes;
  for (const [index, video] of nodes.entries()) {
    const ownDrawing = owned.get(video.id);
    if (
      (targets && !targets.has(video.id)) ||
      video.kind !== "video" ||
      video.locked ||
      (ownDrawing && isDeferredShotDrawing(ownDrawing)) ||
      video.meta?.projectReferenceProxy ||
      video.meta?.classificationMirrorOf
    )
      continue;
    const previous = video.meta?.shotBlockingReferenceSources;
    const oldSources = new Set<string>(Array.isArray(previous) ? previous : []);
    const link = links.get(video.id);
    const selected = link && selectedShotBlockingLink(video, link, byId, ownDrawing);
    const planned = [selected?.startImageId, selected?.endImageId, selected?.momentImageId].filter((id): id is string => !!id);
    const desired = new Set<string>();
    for (const mention of explicitShotDiagramReferences(video.prompt ?? "", diagramUrls)) {
      const candidates = sourcesByUrl.get(mention.url)!;
      const source = resolveShotDiagramSource(candidates, link, edges, video.id, mention.role);
      if (source) desired.add(source);
    }
    if (hasAssignedShotBlockingReferences(video)) {
      for (const id of planned) {
        // Previously declared endpoints already had canvas connections, even in old hand-edited prompts with no chip.
        desired.add(id);
      }
    }
    if (desired.size === oldSources.size && [...desired].every((id) => oldSources.has(id))) continue;
    const obsolete = nextEdges.filter(
      (edge) =>
        edge.target === video.id &&
        edge.viaPromptReference &&
        isOrdinaryImageEdge(edge) &&
        oldSources.has(edge.source) &&
        !desired.has(edge.source),
    );
    if (obsolete.length) {
      const removed = new Set(obsolete.map((e) => e.id));
      nextEdges = nextEdges.filter((e) => !removed.has(e.id));
    }
    for (const source of desired) {
      // A previously materialized edge may have been cut manually. Reloading or delivering another picture must respect that edit.
      if (
        oldSources.has(source) ||
        nextEdges.some((e) => e.target === video.id && e.source === source && isOrdinaryImageEdge(e))
      )
        continue;
      const order = nextEdgeOrderForTarget(nextEdges, video.id);
      nextEdges = [
        ...nextEdges,
        {
          id: createEdgeId(source, video.id, order),
          source,
          target: video.id,
          mode: "character_ref",
          order,
          viaPromptReference: true,
        },
      ];
    }
    if (nextNodes === nodes) nextNodes = nodes.slice();
    nextNodes[index] = { ...video, meta: { ...video.meta, shotBlockingReferenceSources: [...desired] } };
  }
  return { nodes: nextNodes, edges: nextEdges };
}
