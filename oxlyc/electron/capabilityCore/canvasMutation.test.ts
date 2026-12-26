import { expect, it, vi } from "vitest";
import { encodeMention } from "../shared/promptMentions";
import { beginCanvasAssistantTurn, resolveCanvasRequest, scopedCanvasParams } from "./canvasAssistantScope";
import { canvasChatOperation, canvasChatReceipt } from "./canvasChatReceipts";
import type { CanvasSnapshot } from "./canvasGraph";
import { canvasRevision } from "./canvasRevision";
import { dispatch } from "./dispatcher";

function graph(): CanvasSnapshot {
  return {
    capabilityCanvasId: "scene",
    nodes: ["a", "b", "c"].map((id, index) => ({
      id,
      title: id,
      kind: "image",
      position: { x: index * 500, y: 0 },
      ...(id !== "c" && { groupId: "g" }),
      prompt: "private-text",
      meta: { localPath: "private-path" },
    })),
    edges: [{ id: "e", source: "a", target: "b" }],
    groups: [{ id: "g", name: "角色", categoryId: "shots", nodeIds: ["a", "b"], createdAt: 1, updatedAt: 1 }],
  };
}

const scope = { projectId: "fixture", canvasId: "scene" };
function setup(before = graph()) {
  let current = before;
  const apply = vi.fn(async (after: CanvasSnapshot, expected?: CanvasSnapshot) => {
    if (current !== expected) throw new Error("画布已变化");
    current = after;
  });
  const readDoc = vi.fn(async () => current);
  const gateway = { readDoc, apply, confirmPlan: vi.fn(), confirmSpend: vi.fn() };
  const ctx = { makeGateway: () => gateway, runTask: vi.fn() };
  const call = (method: string, params: Record<string, unknown>) =>
    dispatch(method, { projectId: "fixture", ...params }, ctx);
  return { current: () => current, apply, readDoc, call };
}

const rename = { type: "update", nodeId: "a", title: "主角" };
const operations = [rename, { type: "disconnect", edgeIds: ["e"] }];

it("previews and conditionally commits one atomic batch, suppresses transient IDs and verifies touched fields", async () => {
  const t = setup();
  const params = { operations: [...operations, { type: "duplicate", nodeIds: ["b"] }], dryRun: true };
  const revision = canvasRevision(t.current());
  const preview = await t.call("canvas.edit.v2", params);
  expect(preview).toMatchObject({
    performed: false,
    status: "preview",
    results: [],
    revision,
    targetCanvasId: "scene",
    impact: {
      nodes: { updated: { count: 1, ids: ["a"] }, added: { count: 1 } },
      edges: { removed: { count: 1, ids: ["e"] } },
      disconnectedNodes: { ids: ["a", "b"] },
    },
  });
  expect(JSON.stringify(preview)).not.toMatch(/private-|node-/);
  expect(t.current()).toEqual(graph());
  expect(t.apply).not.toHaveBeenCalled();
  expect(canvasChatOperation("canvas.edit", params).label).toContain("预览");
  expect(canvasChatReceipt(scope, "canvas.edit", params, preview)).toEqual({
    status: "done",
    mutation: { state: "preview" },
    message: "已预览影响，未修改画布。",
  });
  const committed = await t.call("canvas.edit.v2", { operations: params.operations, ifRevision: revision });
  expect(t.apply).toHaveBeenCalledTimes(1);
  expect(committed).toMatchObject({
    performed: true,
    status: "applied",
    verification: "matched",
    baseRevision: revision,
    revision: canvasRevision(t.current()),
    results: [{ nodeId: "a" }, { deletedEdgeIds: ["e"] }, { copies: { b: t.current().nodes.at(-1)?.id } }],
  });
  await expect(t.call("canvas.edit.v2", { operations: params.operations, ifRevision: revision })).rejects.toMatchObject(
    { reason: "revision_changed" },
  );
  expect(t.apply).toHaveBeenCalledTimes(1);
});

it("bounds examples and includes only approved fields for preview and verified edits", async () => {
  const before = graph();
  before.nodes.push({ ...before.nodes[0], id: "d" });
  before.nodes[0].position = { x: 1, y: 2, secret: "private-extra" } as { x: number; y: number };
  const t = setup(before);
  const operations = before.nodes.map((n) => ({
    ...rename,
    nodeId: n.id,
    title: "测".repeat(110),
    prompt: "private-new",
    position: { x: 31, y: 72 },
    size: { width: 400, height: 200 },
    references: ["private-url"],
    params: { privateMetadata: "private-meta" },
  }));
  for (const dryRun of [true, false]) {
    const result = (await t.call("canvas.edit", { operations, dryRun, ifRevision: canvasRevision(before) })) as {
      impact: { nodes: { updated: { count: number; examples: unknown[] } } };
    };
    const updated = result.impact.nodes.updated;
    expect(updated.count).toBe(4);
    expect(updated.examples).toHaveLength(3);
    expect(updated.examples[0]).toEqual({
      id: "a",
      before: { title: "a", position: { x: 1, y: 2 }, promptCharacters: "private-text".length },
      after: {
        title: "测".repeat(100),
        titleTruncated: true,
        position: { x: 31, y: 72 },
        size: { width: 400, height: 200 },
        promptCharacters: "private-new".length,
      },
    });
    expect(JSON.stringify(result)).not.toContain("private-");
  }
});

it("expands deletion impact through groups and links, with no false chat receipt", async () => {
  const t = setup();
  const revision = canvasRevision(t.current());
  const params = { nodeIds: ["a"], dryRun: true };
  const preview = await t.call("canvas.deleteNodes.v2", params);
  expect(preview).toMatchObject({
    performed: false,
    status: "preview",
    deleted: [],
    revision,
    impact: {
      nodes: { removed: { count: 1, ids: ["a"] } },
      edges: { removed: { ids: ["e"] } },
      groups: { updated: { ids: ["g"] } },
      disconnectedNodes: { ids: ["a", "b"] },
    },
  });
  expect(canvasChatReceipt(scope, "canvas.deleteNodes", params, preview).message).toContain("未修改");
  expect(t.apply).not.toHaveBeenCalled();
  await expect(t.call("canvas.deleteNodes.v2", { nodeIds: ["a"], ifRevision: revision })).resolves.toMatchObject({
    deleted: ["a"],
    performed: true,
    status: "applied",
    verification: "matched",
  });
  expect(t.apply).toHaveBeenCalledTimes(1);
  expect(t.current().groups?.[0].nodeIds).toEqual(["b"]);
  expect(t.current().edges).toEqual([]);
});

it("uses one precondition across read modes and rejects changed scope, graph or content", async () => {
  const before = graph(),
    revision = canvasRevision(before);
  expect(canvasRevision({ ...before, capabilityLayout: { sizes: {}, busyNodeIds: [] } })).toBe(revision);
  for (const changed of [
    { capabilityCanvasId: "other" },
    { capabilityCategoryId: "other" },
    { groups: [] },
    { edges: [] },
    { selectedNodeIds: ["a"] },
    { nodes: before.nodes.map((n) => ({ ...n, prompt: "changed" })) },
  ]) {
    const t = setup({ ...before, ...changed });
    await expect(t.call("canvas.deleteNodes", { nodeIds: ["a"], ifRevision: revision })).rejects.toMatchObject({
      reason: "revision_changed",
    });
    expect(t.apply).not.toHaveBeenCalled();
  }
});

it("accepts only one of two concurrent conditional writers and skips equivalent changes", async () => {
  const t = setup();
  const change = { operations: [rename], ifRevision: canvasRevision(t.current()) };
  const responses = await Promise.allSettled([t.call("canvas.edit", change), t.call("canvas.edit", change)]);
  expect(responses.map((result) => result.status).sort()).toEqual(["fulfilled", "rejected"]);
  await expect(t.call("canvas.edit", { ...change, ifRevision: canvasRevision(t.current()) })).resolves.toMatchObject({
    status: "unchanged",
    performed: false,
  });
  expect(t.apply).toHaveBeenCalledTimes(2);
});

it("distinguishes an acknowledged write from a different or unavailable read-back without retrying", async () => {
  for (const verification of ["mismatch", "unavailable"]) {
    const t = setup();
    t.readDoc.mockResolvedValueOnce(t.current());
    if (verification === "mismatch") t.readDoc.mockResolvedValueOnce(graph());
    else t.readDoc.mockRejectedValueOnce(new Error("private-path"));
    const result = await t.call("canvas.edit", { operations, ifRevision: canvasRevision(t.current()) });
    expect(result).toMatchObject({
      status: "applied",
      performed: true,
      verification,
      instruction: expect.stringContaining("勿重复"),
    });
    expect(JSON.stringify(result)).not.toContain("private-");
    expect(canvasChatReceipt(scope, "canvas.edit", {}, result).status).toBe("error");
    expect(t.apply).toHaveBeenCalledTimes(1);
  }
});

it("reports the failing operation and rejects malformed preview flags before any write", async () => {
  const t = setup();
  await expect(t.call("canvas.edit.v2", { operations })).rejects.toThrow("缺少");
  await expect(t.call("canvas.deleteNodes.v2", { nodeIds: ["a"] })).rejects.toThrow("缺少");
  for (const invalid of [{ dryRun: "true" }, { dryRun: null }, { ifRevision: "" }, { ifRevision: false }]) {
    await expect(t.call("canvas.edit", { operations, ...invalid })).rejects.toMatchObject({
      reason: "invalid_arguments",
    });
    await expect(t.call("canvas.deleteNodes", { nodeIds: ["a"], ...invalid })).rejects.toMatchObject({
      reason: "invalid_arguments",
    });
  }
  for (const invalid of [
    { ...rename, name: "ignored" },
    { type: "update", nodeId: "b" },
    { ...rename, nodeId: "missing" },
  ])
    await expect(t.call("canvas.edit", { operations: [rename, invalid] })).rejects.toThrow("operations[1]");
  expect(t.apply).not.toHaveBeenCalled();
  expect(t.current()).toEqual(graph());
});

it.each([undefined, true, false])(
  "blocks partial, locked and in-flight deletions for public callers (dryRun=%s)",
  async (dryRun) => {
    const t = setup();
    const remove = (nodeIds: string[]) => t.call("canvas.deleteNodes", { nodeIds, dryRun });
    await expect(remove(["a", "missing"])).rejects.toMatchObject({ reason: "not_found" });
    t.current().nodes[1].locked = true;
    for (const id of ["a", "b"]) await expect(remove([id])).rejects.toMatchObject({ reason: "locked" });
    t.current().nodes[2].status = "recoverable";
    await expect(remove(["c"])).rejects.toMatchObject({ reason: "locked" });
    t.current().capabilityLayout = { sizes: {}, busyNodeIds: ["a"] };
    await expect(remove(["a"])).rejects.toMatchObject({ reason: "locked" });
    expect(t.apply).not.toHaveBeenCalled();
  },
);

it.each(["queued", "running", "recoverable", "pending", "legacy"])(
  "protects inputs to an active task when deleting its upstream node (%s)",
  async (state) => {
    const before = graph();
    if (state === "pending") before.capabilityLayout = { sizes: {}, busyNodeIds: ["b"] };
    else if (state === "legacy") before.nodes[1].runs = [{ status: "running" }];
    else before.nodes[1].status = state;
    const t = setup(before);
    for (const dryRun of [undefined, true, false]) {
      await expect(t.call("canvas.deleteNodes", { nodeIds: ["a", "c"], dryRun })).rejects.toMatchObject({
        reason: "locked",
        message: expect.stringContaining("「b」"),
      });
    }
    expect(t.apply).not.toHaveBeenCalled();
    const unrelated = { nodeIds: ["c"], ifRevision: canvasRevision(before) };
    await expect(t.call("canvas.deleteNodes", unrelated)).resolves.toMatchObject({ verification: "matched" });
    expect(t.current().edges).toEqual(before.edges);
  },
);

it("protects a running video's bound prompt even without a visible input wire", async () => {
  const before = graph();
  before.edges = [];
  const url = "https://fixture.invalid/ref.png";
  before.nodes[0].result = { url, type: "image" };
  Object.assign(before.nodes[1], {
    kind: "video",
    status: "running",
    prompt: encodeMention(url),
    meta: { magicReferenceBindings: [{ url, name: "a", nodeId: "a", canvasId: "scene", ordinal: 0 }] },
  });
  const t = setup(before);
  await expect(t.call("canvas.deleteNodes", { nodeIds: ["a"] })).rejects.toMatchObject({ reason: "locked" });
  expect(t.apply).not.toHaveBeenCalled();
  expect(t.current().nodes[1].prompt).toBe(encodeMention(url));
  before.nodes[1].status = "succeeded";
  await expect(t.call("canvas.deleteNodes", { nodeIds: ["a"] })).resolves.toMatchObject({ deleted: ["a"] });
  expect(t.current().nodes[0].prompt).toBe("@a");
});

it("uses actual indirect targets in a scoped preview and never grants authority or blocks the next valid edit", async () => {
  const message = "调整节点 A 的连线和标题";
  const release = beginCanvasAssistantTurn({ ...scope, agent: "hermes", message });
  const t = setup();
  try {
    resolveCanvasRequest(
      scopedCanvasParams(scope, "canvas.resolveRequest", {
        userQuote: message,
        effects: ["connect", "edit"],
        target: "节点 A",
        nodeIds: ["a"],
      }),
    );
    const edit = (rows: unknown[], dryRun: boolean) =>
      t.call("canvas.edit", scopedCanvasParams(scope, "canvas.edit", { dryRun, operations: rows }));
    await expect(edit(operations, true)).rejects.toMatchObject({ reason: "target_out_of_scope" });
    expect(t.apply).not.toHaveBeenCalled();
    await expect(edit([rename], false)).resolves.toMatchObject({ performed: true, verification: "matched" });
    expect(t.apply).toHaveBeenCalledTimes(1);
  } finally {
    release();
  }
});
