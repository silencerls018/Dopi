import { expect, it } from "vitest";
import { materializeShotBlockingEdges } from "./shotBlockingAssetEdges";

const result = (name: string) => ({ type: "image", id: name, url: "oxlyc-local://asset/p/" + name + ".png" });
const chip = (name: string) => "@[asset:" + encodeURIComponent(result(name).url) + "]";
const draft = (id: string, video: string, filename = id) => ({
  id,
  kind: "image",
  result: result(filename),
  meta: { sceneDraftKey: "shot-blocking:" + video, blockingForVideoNodeId: video },
});
const video = (id: string) => ({ id, kind: "video", title: id, prompt: "[素材引用]\n", meta: {} });
const a = { ...draft("a", "A"), history: [result("previous")] };
const b = draft("b", "B");
const target = {
  ...video("B"),
  prompt: "[素材引用]\n" + chip("scene") + "\n" + chip("previous") + "\n" + chip("b"),
  meta: { shotBlockingReferenceMentions: true, shotBlockingEndpoints: { startVideoId: "A", endVideoId: "B" } },
};
const nodes = [video("A"), a, b, target];
const prior = { id: "scene-B", source: "scene", target: "B", mode: "character_ref", order: 6 };

it("creates native ordered picture edges for two pinned endpoints and preserves existing connections and text", () => {
  const graph = materializeShotBlockingEdges(nodes, [prior]);
  expect(graph.edges.map((e) => [e.source, e.target, e.mode, e.order])).toEqual([
    ["scene", "B", "character_ref", 6],
    ["a", "B", "character_ref", 7],
    ["b", "B", "character_ref", 8],
  ]);
  expect(graph.edges[0]).toBe(prior);
  expect(graph.nodes[3].prompt).toBe(target.prompt);
  expect(materializeShotBlockingEdges(graph.nodes, graph.edges).edges).toBe(graph.edges);
  const cut = graph.edges.filter((e) => e.source !== "a");
  expect(materializeShotBlockingEdges(graph.nodes, cut).edges).toBe(cut);
});
it("uses one existing hand-drawn edge and can remove an automatic edge when its native chip is removed", () => {
  const manual = { id: "hand", source: "a", target: "B", mode: "reference", order: 2 };
  const graph = materializeShotBlockingEdges(nodes, [manual]);
  expect(graph.edges.filter((e) => e.source === "a")).toEqual([manual]);
  const cleared = graph.nodes.map((n) =>
    n.id === "B"
      ? {
          ...n,
          prompt: "[素材引用]\n手写站位说明",
          meta: { ...n.meta, shotBlockingEndpoints: undefined, shotBlockingReferenceMentions: false },
        }
      : n,
  );
  expect(materializeShotBlockingEdges(cleared, graph.edges).edges).toEqual([manual]);
});
it("migrates explicitly assigned start and end cards without rewriting a legacy text-only shot", () => {
  const old = { ...target, prompt: "原剧本和手写的走位" };
  const graph = materializeShotBlockingEdges([video("A"), a, b, old], []);
  expect(graph.nodes[3].prompt).toBe(old.prompt);
  expect(graph.edges.map((e) => e.source)).toEqual(["a", "b"]);
});
it("uses the surviving source card when an older shot references another shot at both ends", () => {
  const saved = { ...target, prompt: "原文", meta: { shotBlockingEndpoints: { startVideoId: "A", endVideoId: "A" } } };
  const graph = materializeShotBlockingEdges([video("A"), a, saved], []);
  expect(graph.edges.map((e) => [e.source, e.target])).toEqual([["a", "B"]]);
});
it("connects a pending asset before it is delivered, then keeps its one original edge when both ends use its file", () => {
  const current = {
    ...target,
    meta: { ...target.meta, shotBlockingEndpoints: { startVideoId: "B", endVideoId: "B" } },
    prompt: "[素材引用]",
  };
  const first = materializeShotBlockingEdges([{ ...b, result: undefined }, current], []);
  expect(first.edges).toHaveLength(1);
  const saved = first.nodes.map((n) =>
    n.kind === "image" ? b : { ...n, prompt: "[素材引用]\n" + chip("b") + "\n" + chip("b") },
  );
  expect(materializeShotBlockingEdges(saved, first.edges).edges).toBe(first.edges);
});
it("does not guess between cards sharing a file when an unrelated shot mentions it by URL", () => {
  const extra = { ...video("C"), prompt: "[素材引用]\n" + chip("a") };
  const saved = materializeShotBlockingEdges([a, draft("other", "B", "a"), extra], []);
  expect(saved.edges).toHaveLength(0);
});
