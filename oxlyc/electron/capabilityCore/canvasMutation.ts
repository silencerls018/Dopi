import { isDeepStrictEqual } from "node:util";
import { canvasLayoutProtection } from "../shared/canvasLayoutProtection";
import { CanvasOperationRejected } from "../shared/canvasOperationRejected";
import type { CanvasNode, CanvasSnapshot } from "./canvasGraph";
import { canvasNodeText } from "./canvasNodeText";
import { canvasRevision } from "./canvasRevision";
import type { ProjectGateway } from "./gateway";

type Entity = { id: string; [key: string]: unknown };
type Review = (before: CanvasSnapshot, after: CanvasSnapshot) => void;
export type CanvasMutationOptions = { dryRun?: boolean; ifRevision?: string; reviewPreview?: Review };

/** Never cast a malformed preview flag to false and accidentally execute it. */
export function canvasMutationOptions(params: Record<string, unknown>, reviewPreview: Review): CanvasMutationOptions {
  const { dryRun, ifRevision } = params;
  if (dryRun !== undefined && typeof dryRun !== "boolean")
    throw new CanvasOperationRejected("dryRun 必须是布尔值，预览请传 true。", "invalid_arguments");
  if (ifRevision !== undefined && (typeof ifRevision !== "string" || !/^[a-f0-9]{64}$/.test(ifRevision)))
    throw new CanvasOperationRejected("ifRevision 须使用同一画布最近读取或预览返回的 revision。", "invalid_arguments");
  return { dryRun, ifRevision, reviewPreview };
}

function same(left: unknown, right: unknown) {
  return isDeepStrictEqual(left, right) || JSON.stringify(left) === JSON.stringify(right);
}

/** Deleting an upstream source can rewrite a surviving video's prompt even without a visible wire.
 * Compare the actual proposal. Active tasks can still publish their own updates outside deletion. */
export function canvasLockConflict(
  before: CanvasSnapshot,
  after: CanvasSnapshot,
  operation: "edit" | "delete" = "edit",
) {
  const pending = operation === "delete" ? new Set(before.capabilityLayout?.busyNodeIds) : undefined;
  const protectedNodes = before.nodes.filter(
    (node) => node.locked || (pending && canvasLayoutProtection(node, pending) === "active"),
  );
  if (!protectedNodes.length) return;
  const nodes = new Map(after.nodes.map((node) => [node.id, node]));
  const ids = new Set(protectedNodes.map((node) => node.id));
  function inputs(graph: CanvasSnapshot) {
    const targets = new Map<string, CanvasSnapshot["edges"]>();
    for (const edge of graph.edges) {
      if (!ids.has(edge.target)) continue;
      const list = targets.get(edge.target) ?? [];
      list.push(edge);
      targets.set(edge.target, list);
    }
    return targets;
  }
  const prior = inputs(before),
    proposed = inputs(after);
  for (const node of protectedNodes) {
    if (same(node, nodes.get(node.id)) && same(prior.get(node.id), proposed.get(node.id))) continue;
    if (node.locked) return `节点已锁定，请先在画布解锁: ${node.title || node.id}`;
    return `删除会影响「${node.title || node.id}」的未完成任务，未删除任何节点。请先核实任务状态。`;
  }
}

function byId<T extends Entity>(items: T[]) {
  const index = new Map(items.map((item) => [item.id, item]));
  if (index.size !== items.length)
    throw new CanvasOperationRejected("画布存在重复 ID，请先在应用中核对节点、分组和连线。", "ambiguous_target");
  return index;
}

function sample(ids: string[]) {
  return { count: ids.length, ids: ids.slice(0, 20), ...(ids.length > 20 && { truncated: true }) };
}

/** Project only changed public fields. Keep document text, URLs and internal metadata out of the diff. */
function nodeExample(node: CanvasNode, keys: string[]) {
  const { position, size } = node;
  return {
    ...(keys.includes("title") &&
      typeof node.title === "string" && {
        title: node.title.slice(0, 100).replace(/[\uD800-\uDBFF]$/u, ""),
        ...(node.title.length > 100 && { titleTruncated: true }),
      }),
    ...(keys.includes("position") &&
      Number.isFinite(position?.x) &&
      Number.isFinite(position?.y) && { position: { x: position.x, y: position.y } }),
    ...(keys.includes("size") &&
      size &&
      Number.isFinite(size.width) &&
      Number.isFinite(size.height) && { size: { width: size.width, height: size.height } }),
    ...((keys.includes("prompt") || keys.includes("contentJson")) && { promptCharacters: canvasNodeText(node).length }),
  };
}

function changes<T extends Entity>(
  original: T[],
  proposed: T[],
  preview: boolean,
  project?: (item: T, keys: string[]) => object,
) {
  const before = byId(original),
    after = byId(proposed);
  const added: string[] = [],
    removed: string[] = [];
  const updated = new Map<string, string[]>();
  for (const [id, item] of after) {
    const old = before.get(id);
    if (!old) added.push(id);
    else if (!same(item, old)) {
      const keys = new Set([...Object.keys(item), ...Object.keys(old)]);
      updated.set(
        id,
        [...keys].filter((key) => !same(item[key], old[key])),
      );
    }
  }
  for (const id of before.keys()) if (!after.has(id)) removed.push(id);
  const examples = [];
  if (project)
    for (const [id, keys] of updated) {
      const prior = project(before.get(id)!, keys);
      const next = project(after.get(id)!, keys);
      if (Object.keys(prior).length || Object.keys(next).length) examples.push({ id, before: prior, after: next });
      if (examples.length === 3) break;
    }
  const summary = {
    // IDs allocated while previewing a duplicate or group will never be committed.
    ...(added.length && { added: preview ? { count: added.length } : sample(added) }),
    ...(updated.size && { updated: { ...sample([...updated.keys()]), ...(examples.length && { examples }) } }),
    ...(removed.length && { removed: sample(removed) }),
  };
  function verified(items: Entity[]) {
    const actual = byId(items);
    if (removed.some((id) => actual.has(id))) return false;
    function matches(id: string, keys: string[]) {
      const found = actual.get(id),
        planned = after.get(id);
      return Boolean(found && planned && keys.every((key) => same(found[key], planned[key])));
    }
    for (const id of added) if (!matches(id, Object.keys(after.get(id)!))) return false;
    for (const [id, keys] of updated) if (!matches(id, keys)) return false;
    return true;
  }
  return { summary, verified, removed, changed: Boolean(added.length || updated.size || removed.length) };
}

/** Validate against the agent's last read, then let the gateway compare against
 * this read a second time at commit. The preview uses the same graph transforms
 * and scope review, without sending a write to the store or recording undo. */
export function planCanvasMutation(
  before: CanvasSnapshot,
  options: CanvasMutationOptions = {},
  operation: "edit" | "delete" = "edit",
) {
  const { dryRun, ifRevision } = options;
  const guarded = dryRun !== undefined || ifRevision !== undefined;
  const revision = guarded ? canvasRevision(before) : undefined;
  if (ifRevision !== undefined && ifRevision !== revision)
    throw new CanvasOperationRejected(
      "画布版本已变化，未执行。请重新读取或预览，核对目标后使用新的 revision。",
      "revision_changed",
    );

  return async (gateway: ProjectGateway, after: CanvasSnapshot) => {
    const locked = canvasLockConflict(before, after, operation);
    if (locked) throw new CanvasOperationRejected(locked, "locked");
    if (dryRun) options.reviewPreview?.(before, after);
    if (!guarded) {
      if (after !== before) await gateway.apply(after, before);
      return {};
    }
    const nodes = changes(before.nodes, after.nodes, Boolean(dryRun), nodeExample);
    const edges = changes(before.edges, after.edges, Boolean(dryRun));
    const groups = changes(before.groups ?? [], after.groups ?? [], Boolean(dryRun));
    const removed = new Set(edges.removed);
    const disconnected = new Set<string>();
    for (const edge of before.edges)
      if (removed.has(edge.id)) {
        disconnected.add(edge.source);
        disconnected.add(edge.target);
      }
    const impact = {
      ...(nodes.changed && { nodes: nodes.summary }),
      ...(edges.changed && { edges: edges.summary }),
      ...(groups.changed && { groups: groups.summary }),
      ...(disconnected.size && { disconnectedNodes: sample([...disconnected]) }),
    };
    const target = { targetCanvasId: before.capabilityCanvasId, impact };
    if (dryRun) return { ...target, status: "preview", performed: false, revision };
    if (!nodes.changed && !edges.changed && !groups.changed)
      return { ...target, status: "unchanged", performed: false, revision };

    await gateway.apply(after, before);
    const receipt = { ...target, status: "applied", performed: true, baseRevision: revision };
    const instruction = "写入已提交，但未核实当前结果。请先重读目标，勿重复提交。";
    // The renderer may normalize data. Verify the touched fields from the owning
    // gateway, without treating an unrelated edit as a failure of this batch.
    try {
      const current = await gateway.readDoc();
      if (
        current.capabilityCanvasId === before.capabilityCanvasId &&
        nodes.verified(current.nodes) &&
        edges.verified(current.edges) &&
        groups.verified(current.groups ?? [])
      )
        return { ...receipt, verification: "matched", revision: canvasRevision(current) };
      return { ...receipt, verification: "mismatch", instruction };
    } catch {
      return { ...receipt, verification: "unavailable", instruction };
    }
  };
}
