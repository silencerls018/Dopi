import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { createRequire } from "node:module";
import { execFileSync } from "node:child_process";

const fixturesDir = path.dirname(fileURLToPath(import.meta.url));
const projectId = "project-perf-fixture-0001";
const baseUrl = `oxlyc-local://asset/${projectId}/assets/imported`;

function makeNode(kind, index) {
  const id = `fixture-${kind}-${index}`;
  const isVideo = kind === "video";
  const slot = index % 35;
  const complete = isVideo ? slot < 17 : (index - 70) % 2 === 0 || kind === "asset";
  // Pairs of completed nodes share a source, as in the original benchmark.
  const assetIndex = isVideo ? slot : Math.floor((index - 70) / 4);
  const type = isVideo ? "video" : "image";
  const result = complete ? {
    id: `result-${index}`, type, createdAt: 1,
    url: isVideo ? `${baseUrl}/clip-${assetIndex}.mp4` : `${baseUrl}/still-${assetIndex}.png`,
    ...(!isVideo && assetIndex < 6 ? { thumbnailUrl: `${baseUrl}/still-${assetIndex}.png` } : {}),
  } : undefined;
  const history = result ? [result] : [];
  if (isVideo && slot < 4) {
    history.unshift({ ...result, id: `previous-${index}`, url: `${baseUrl}/clip-${17 + slot}.mp4` });
  }
  const meta = isVideo
    ? { size: "16:9", resolution: "720p", duration: 5 + index % 3, ...(complete ? { videoWidth: 1280, videoHeight: 720 } : {}) }
    : { resolution: "1k", ...(complete ? { imageWidth: assetIndex === 6 ? 3024 : 1254, imageHeight: assetIndex === 6 ? 5116 : 1254 } : {}) };
  return {
    id, kind, title: `测试节点 ${index + 1}`, categoryId: "shots", shotIndex: index + 1,
    renderKind: "shot-frame", position: { x: 80 + (index % 8) * 380, y: 80 + Math.floor(index / 8) * 360 },
    size: { width: 320, height: 240 }, prompt: `测试镜头 ${index + 1}`,
    references: [], history, meta, result, status: result ? "success" : "idle",
  };
}

function makeSnapshot() {
  const kinds = [["video", 70], ["character", 8], ["scene", 8], ["image", 8], ["asset", 2]];
  const nodes = kinds.flatMap(([kind, count]) => Array(count).fill(kind)).map(makeNode);
  const edge = (index, source, target) => ({
    id: `edge-${index}`, source: nodes[source].id, target: nodes[target].id, mode: "style_ref", order: 0,
  });
  const edges = [
    ...nodes.slice(1).map((_, index) => edge(index, index, index + 1)),
    ...nodes.slice(0, 61).map((_, index) => edge(95 + index, index, index + 8)),
  ];
  const timelineNodes = [
    ...nodes.slice(0, 14),
    ...[70, 74, 78, 82, 86, 90].map(index => nodes[index]),
  ];
  const clips = timelineNodes.map((node, index) => ({
    id: `clip-${index}`, type: "video", sourceNodeId: node.id, label: `镜头 ${index + 1}`,
    startFrame: index * 150, endFrame: (index + 1) * 150, frameCount: 150,
    offsetStartFrame: 0, offsetEndFrame: 0, url: node.result.url, thumbnailUrl: node.result.url,
  }));
  return {
    id: projectId, name: "ZZ 性能基准 fixture", version: 2, revision: 1,
    createdAt: 1, updatedAt: 1, savedAt: 1, lastKnownRootPath: "",
    payload: {
      workbenchDocument: null,
      storyboardPlan: null, storyboardPlanCommitted: false,
      generationCanvas: { nodes, edges, selectedNodeIds: [], groups: [] },
      timeline: { version: 1, fps: 30, scale: 1, playheadFrame: 0, tracks: [
        { id: "imageTrack", type: "image", label: "图片轨", clips: [] },
        { id: "videoTrack", type: "video", label: "视频轨", clips },
      ] },
    },
  };
}

export function writePerfMedia(projectRoot) {
  const assets = path.join(projectRoot, "assets", "imported");
  fs.mkdirSync(assets, { recursive: true });
  const ffmpeg = createRequire(import.meta.url)("@ffmpeg-installer/ffmpeg").path;
  function render(input, filters, file) {
    execFileSync(ffmpeg, ["-v", "error", "-y", ...input, ...filters, "-threads", "2", path.join(assets, file)], { windowsHide: true });
  }
  for (let i = 0; i < 7; i++) {
    const size = i === 6 ? "3024:5116" : "1254:1254";
    render(["-i", path.join(fixturesDir, i % 2 ? "reference-a.png" : "reference-b.png")],
      ["-vf", `scale=${size},hue=h=${i * 35}`, "-frames:v", "1"], `still-${i}.png`);
  }
  for (let i = 0; i < 21; i++) {
    render(["-f", "lavfi", "-i", "testsrc2=s=1280x720:r=30"],
      ["-vf", `hue=h=${i * 17}`, "-t", String(5 + i % 3), "-c:v", "libx264", "-preset", "ultrafast", "-crf", "32", "-pix_fmt", "yuv420p"],
      `clip-${i}.mp4`);
  }
}

// Usage: node tests/ux/fixtures/gen-perf-fixture.mjs [projects directory]
if (process.argv[1] && pathToFileURL(path.resolve(process.argv[1])).href === import.meta.url) {
  const record = makeSnapshot();
  const projects = process.argv[2] || path.join(os.homedir(), "Documents", "oxlyc Projects");
  const root = path.resolve(projects, `ZZ-perf-fixture-${projectId}`);
  writePerfMedia(root);
  const snapshot = path.join(fixturesDir, "perf-heavy.project.json");
  fs.writeFileSync(snapshot, JSON.stringify(record, null, 1) + "\n");
  fs.mkdirSync(path.join(root, ".oxlyc"), { recursive: true });
  fs.writeFileSync(path.join(root, ".oxlyc", "project.json"), JSON.stringify({ ...record, lastKnownRootPath: root }));
  console.log(`已生成合成性能样本：${root}`);
}
