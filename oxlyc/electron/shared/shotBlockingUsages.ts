import {
  isOrdinaryImageEdge,
  resolveShotDiagramSource,
  shotDiagramSources,
  type ShotDiagramEdge,
  type ShotDiagramNode,
} from "./shotBlockingAssetEdges";
import { hasAssignedShotBlockingReferences, shotBlockingLinksForCanvas } from "./shotBlockingLinks";
import { explicitShotDiagramReferences, shotBlockingMentionRows } from "./shotBlockingMentions";

export type ShotBlockingUsageRole = "start" | "end" | "both" | "moment" | "reference";
export type ShotBlockingUsage = {
  imageId: string;
  imageTitle: string;
  videoId: string;
  videoTitle: string;
  role: ShotBlockingUsageRole;
  pending: boolean;
  historical: boolean;
  fileUrl?: string;
};
const roleOrder = { start: 0, both: 0, end: 1, moment: 2, reference: 3 };

/** Report actual ordinary connections and native file mentions in either direction on the selected canvas. */
export function shotBlockingUsagesForNode(
  nodeId: string,
  nodes: readonly ShotDiagramNode[],
  edges: readonly ShotDiagramEdge[],
): ShotBlockingUsage[] {
  const byId = new Map(nodes.map((node) => [node.id, node]));
  const selected = byId.get(nodeId);
  if (!selected || !["image", "video"].includes(selected.kind)) return [];
  const selectingImage = selected.kind === "image";
  const { diagrams, sourcesByUrl } = shotDiagramSources(nodes);
  const images = new Map(diagrams.map((image) => [image.id, image]));
  if (!images.size || (selectingImage && !images.has(nodeId))) return [];
  const knownUrls = new Set(sourcesByUrl.keys());
  const links = new Map(shotBlockingLinksForCanvas(nodes).map((link) => [link.videoId, link]));
  const usages: ShotBlockingUsage[] = [];
  for (const video of selectingImage ? nodes : [selected]) {
    if (video.kind !== "video" || video.meta?.projectReferenceProxy || video.meta?.classificationMirrorOf) continue;
    const link = links.get(video.id);
    const assigned = hasAssignedShotBlockingReferences(video);
    const connections = edges.filter(
      (edge) => edge.target === video.id && isOrdinaryImageEdge(edge) && images.has(edge.source),
    );
    const mentions = explicitShotDiagramReferences(video.prompt ?? "", knownUrls);
    const mentioned = new Set<string>();
    const entries = new Map<string, ShotBlockingUsage>();
    function add(id: string, url?: string, role?: ShotBlockingUsageRole) {
      if (selectingImage && nodeId !== id) return;
      const image = images.get(id)!;
      const current = image.result as { type?: string; url?: string } | undefined;
      const currentUrl = current?.type === "image" ? current.url : undefined;
      const historical = !!url && url !== currentUrl;
      const pending = !(url || currentUrl);
      const fileUrl = url || currentUrl;
      const key = JSON.stringify([id, fileUrl]);
      if (!role) {
        role = "reference";
        if (assigned && link) {
          if (link.startImageId === id) role = link.endImageId === id ? "both" : "start";
          else if (link.endImageId === id) role = "end";
          else if (link.momentImageId === id) role = "moment";
        }
      }
      const existing = entries.get(key);
      if (existing) {
        if (existing.role === "reference" || role === "both") existing.role = role;
        else if ((existing.role === "start" && role === "end") || (existing.role === "end" && role === "start"))
          existing.role = "both";
        return;
      }
      const owner = byId.get(String(image.meta?.blockingForVideoNodeId))?.title?.trim();
      const shot = owner?.match(/^N\d+/iu)?.[0] ?? owner;
      entries.set(key, {
        imageId: id,
        imageTitle: [shot, image.title || "站位"].filter(Boolean).join(" · "),
        videoId: video.id,
        videoTitle: video.title || "视频",
        role,
        pending,
        historical,
        fileUrl,
      });
    }
    for (const mention of mentions) {
      const source = resolveShotDiagramSource(sourcesByUrl.get(mention.url)!, link, connections, video.id, mention.role);
      if (source) {
        mentioned.add(source);
        add(source, mention.url, mention.role);
      }
    }
    const unmentioned = connections.filter(
      (edge) => !mentioned.has(edge.source) && (!selectingImage || edge.source === nodeId),
    );
    const rows =
      unmentioned.some((edge) => edge.viaPromptReference) && link ? shotBlockingMentionRows(video, nodes, link) : [];
    for (const edge of unmentioned) {
      const row = edge.viaPromptReference ? rows.find((item) => item.imageId === edge.source) : undefined;
      add(edge.source, row?.url);
    }
    usages.push(...entries.values());
  }
  return usages.sort(
    (a, b) =>
      a.videoTitle.localeCompare(b.videoTitle, "zh-CN", { numeric: true }) ||
      roleOrder[a.role] - roleOrder[b.role] ||
      a.imageTitle.localeCompare(b.imageTitle, "zh-CN", { numeric: true }),
  );
}
