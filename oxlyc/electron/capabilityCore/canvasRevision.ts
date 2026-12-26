import { createHash } from "node:crypto";
import type { CanvasSnapshot } from "./canvasGraph";

/** Fingerprint the same raw graph for reads, previews and conditional writes.
 * Renderer measurements and session-only view metadata do not identify the document. */
export function canvasRevision(snapshot: CanvasSnapshot): string {
  return createHash("sha256")
    .update(
      JSON.stringify([
        snapshot.capabilityCanvasId,
        snapshot.capabilityCategoryId,
        snapshot.nodes,
        snapshot.edges,
        snapshot.groups ?? [],
        snapshot.selectedNodeIds ?? [],
      ]),
    )
    .digest("hex");
}
