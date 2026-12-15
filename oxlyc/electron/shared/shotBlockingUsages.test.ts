import { expect, it } from "vitest";
import { materializeShotBlockingEdges, type ShotDiagramNode } from "./shotBlockingAssetEdges";
import { shotBlockingUsagesForNode } from "./shotBlockingUsages";

const file = (id: string) => ({ type: "image", id, url: "file:///" + id + ".png" });
const chip = (id: string) => "@[asset:" + encodeURIComponent(file(id).url) + "]";
const diagram = (owner: string): ShotDiagramNode => ({
  id: "img" + owner,
  kind: "image",
  title: "站位",
  result: file(owner),
  meta: { blockingForVideoNodeId: owner, sceneDraftKey: "shot-blocking:" + owner },
});
const video = (id: string, start: string | null, end: string | null): ShotDiagramNode => ({
  id,
  kind: "video",
  title: id + " | 镜头",
  prompt: "",
  meta: { shotBlockingEndpoints: { startVideoId: start, endVideoId: end } },
});
const base = { ...diagram("N14"), history: [file("old14")] };
const target = {
  ...video("N13", "N14", "N13"),
  prompt: "[素材引用]\n起始站位图：" + chip("old14") + "\n结束站位图：" + chip("N13"),
};
const nodes = [base, diagram("N13"), video("N14", "N14", "N14"), target, video("N15", null, "N14")];
const edge = (source: string, target: string, mode = "character_ref") => ({
  id: source + "-" + target,
  source,
  target,
  mode,
});

it("reports every actual use in both directions, with the pinned version at the correct shot endpoint", () => {
  const graph = materializeShotBlockingEdges(nodes, []);
  const fromImage = shotBlockingUsagesForNode(base.id, graph.nodes, graph.edges);
  expect(fromImage.map((u) => [u.videoId, u.role, u.historical, u.pending])).toEqual([
    ["N13", "start", true, false],
    ["N14", "both", false, false],
    ["N15", "end", false, false],
  ]);
  for (const usage of fromImage)
    expect(shotBlockingUsagesForNode(usage.videoId, graph.nodes, graph.edges)).toContainEqual(usage);
  expect(shotBlockingUsagesForNode("N13", graph.nodes, graph.edges).map((u) => [u.imageTitle, u.role])).toEqual([
    ["N14 · 站位", "start"],
    ["N13 · 站位", "end"],
  ]);
});
it("continues to report a native mention after cutting its line and removes the usage when both are gone", () => {
  expect(shotBlockingUsagesForNode(base.id, nodes, []).map((u) => u.videoId)).toEqual(["N13"]);
  expect(
    shotBlockingUsagesForNode(
      base.id,
      nodes.map((n) => ({ ...n, prompt: "[对白]\n" + chip("old14") })),
      [],
    ),
  ).toEqual([]);
});
it("shows two separately identified versions of one card and merges repeated mentions of the same file", () => {
  const prompt = "[素材引用]\n起始站位图：" + chip("old14") + "\n结束站位图：" + chip("N14") + "\n" + chip("N14");
  const graph = [base, { id: "V", kind: "video", prompt }];
  expect(shotBlockingUsagesForNode("V", graph, [edge(base.id, "V")]).map((u) => [u.role, u.historical])).toEqual([
    ["start", true],
    ["end", false],
  ]);
});
it("treats an unassigned ordinary connection as a reference, excluding other assets and first-frame wires", () => {
  const graph = [
    { id: "V", kind: "video" },
    base,
    diagram("N20"),
    { id: "actor", kind: "image", result: file("actor") },
    { id: "pending", kind: "image", meta: { sceneBlockingSceneId: "s", sceneBlockingSlot: "B" } },
  ];
  const edges = [edge("pending", "V"), edge("actor", "V"), edge(base.id, "V", "first_frame"), edge("imgN20", "V")];
  expect(
    shotBlockingUsagesForNode("V", graph, edges)
      .map((u) => [u.imageId, u.role, u.pending])
      .sort(),
  ).toEqual([
    ["imgN20", "reference", false],
    ["pending", "reference", true],
  ]);
  expect(shotBlockingUsagesForNode("actor", graph, edges)).toEqual([]);
});
it("does not attribute a reused physical file to multiple cards without an identifiable source", () => {
  const duplicate = { ...diagram("N16"), result: base.result };
  const graph = [base, duplicate, { id: "V", kind: "video", prompt: "[素材引用]\n" + chip("N14") }];
  expect(shotBlockingUsagesForNode("V", graph, [])).toEqual([]);
  expect(shotBlockingUsagesForNode("V", graph, [edge(duplicate.id, "V")]).map((u) => u.imageId)).toEqual([
    duplicate.id,
  ]);
});

it("keeps distinct historical files for each endpoint and respects authored roles when cards share a file", () => {
  const history = [file("old14"), file("older14")];
  const oldFiles = "[素材引用]\n起始站位图：" + chip("old14") + "\n结束站位图：" + chip("older14");
  const graph = [
    { ...base, history },
    { ...target, prompt: oldFiles },
  ];
  expect(shotBlockingUsagesForNode(base.id, graph, []).map((u) => [u.role, u.fileUrl])).toEqual([
    ["start", history[0].url],
    ["end", history[1].url],
  ]);
  const second = { ...diagram("N16"), result: base.result };
  const shared = { ...video("X", "N14", "N16"), prompt: "[素材引用]\n结束站位图：" + chip("N14") };
  expect(shotBlockingUsagesForNode("X", [base, second, shared], []).map((u) => [u.imageId, u.role])).toEqual([
    [second.id, "end"],
  ]);
});
