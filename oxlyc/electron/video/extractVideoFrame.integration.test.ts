import { execFileSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterAll, beforeAll, expect, it, vi } from "vitest";
import { absolutePathFromLocalAssetUrl } from "../assets/localAssetFile";
import { resolveFfmpegPath } from "../export/ffmpegPath";
import { createProject } from "../runtime";
import { extractVideoFrameToAsset, type VideoFrameWhich } from "./extractVideoFrame";

let temp: string;
let projectId: string;
vi.mock("electron", () => ({ app: { getPath: () => temp, getAppPath: () => process.cwd() } }));

const ffmpeg = resolveFfmpegPath();
const frames = [32, 128, 224].map(gray => Buffer.alloc(16 * 16 * 3, gray));
const video = (fps: number) => path.join(temp, `gray-${fps}.mov`);

beforeAll(() => {
  temp = fs.mkdtempSync(path.join(os.tmpdir(), "oxlyc-frame-test-"));
  projectId = (createProject({ rootPath: path.join(temp, "project"), name: "Frame test", payload: {} }) as { id: string }).id;
  for (const fps of [1, 25]) {
    execFileSync(ffmpeg, [
      "-v", "error", "-f", "rawvideo", "-pix_fmt", "rgb24", "-s", "16x16",
      "-r", String(fps), "-i", "pipe:0", "-c:v", "png", video(fps),
    ], { input: Buffer.concat(frames), windowsHide: true });
  }
});

afterAll(() => {
  if (temp && path.dirname(temp) === os.tmpdir() && path.basename(temp).startsWith("oxlyc-frame-test-")) {
    fs.rmSync(temp, { recursive: true, force: true });
  }
});

it.each<{ fps: number; which: VideoFrameWhich; expected: number }>([
  { fps: 1, which: "first", expected: 0 },
  { fps: 1, which: 1, expected: 1 },
  { fps: 1, which: "last", expected: 2 },
  { fps: 1, which: 3, expected: 2 }, // Playback ended. The final frame began at 2s.
  { fps: 25, which: "last", expected: 2 },
])("extracts frame $expected for $which at $fps fps", async ({ fps, which, expected }) => {
  const { url } = await extractVideoFrameToAsset({ projectId, videoUrl: video(fps), which });
  const file = absolutePathFromLocalAssetUrl(url, projectId);
  expect(file).toBeTruthy();
  const pixels = execFileSync(ffmpeg, [
    "-v", "error", "-i", file!, "-f", "rawvideo", "-pix_fmt", "rgb24", "pipe:1",
  ], { windowsHide: true });
  expect(pixels.equals(frames[expected])).toBe(true);
});

it("rejects an undecodable source", async () => {
  const broken = path.join(temp, "broken.mov");
  fs.writeFileSync(broken, "invalid video");
  await expect(extractVideoFrameToAsset({ projectId, videoUrl: broken, which: "first" }))
    .rejects.toMatchObject({ name: "VideoFrameError" });
});
