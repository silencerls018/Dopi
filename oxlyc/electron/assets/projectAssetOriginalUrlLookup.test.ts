import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";

const roots = vi.hoisted(() => new Map<string, string>());

vi.mock("../projects/repository", async (importOriginal) => {
  const original = await importOriginal<typeof import("../projects/repository")>();
  return {
    ...original,
    projectDirById: (projectId: string) => roots.get(projectId) || null,
    readProject: () => null,
  };
});

import { findProjectAssetPathByOriginalUrl, writeAsset, type LocalAssetRecord } from "./projectAssetStore";

const tempDirs: string[] = [];

afterEach(() => {
  roots.clear();
  for (const dir of tempDirs.splice(0)) fs.rmSync(dir, { recursive: true, force: true });
});

describe("findProjectAssetPathByOriginalUrl", () => {
  it('retains the media extension when a provider filename is truncated', () => {
    const root = fs.mkdtempSync(path.join(os.tmpdir(), 'oxlyc-long-asset-name-'));
    tempDirs.push(root);
    roots.set('project-a', root);
    const asset = writeAsset('project-a', Buffer.from('fixture'), `${'x'.repeat(160)}.png`, 'image/png', { kind: 'imported' }) as LocalAssetRecord;
    expect(asset.data.relativePath).toMatch(/\.png$/);
    expect(fs.readFileSync(asset.data.absolutePath, 'utf8')).toBe('fixture');
  });

  it("旧 clip 只有 providerUrl 时优先找回项目本地原件", () => {
    const root = fs.mkdtempSync(path.join(os.tmpdir(), "oxlyc-original-url-"));
    tempDirs.push(root);
    roots.set("project-a", root);
    const videoDir = path.join(root, "assets", "generated", "videos");
    fs.mkdirSync(videoDir, { recursive: true });
    const videoPath = path.join(videoDir, "result.mp4");
    fs.writeFileSync(videoPath, Buffer.from("video"));
    fs.writeFileSync(`${videoPath}.meta`, JSON.stringify({
      kind: "generated",
      originalUrl: "https://libtv-res.liblib.art/result.mp4",
    }));

    expect(findProjectAssetPathByOriginalUrl(
      "project-a",
      "https://libtv-res.liblib.art/result.mp4",
    )).toBe(videoPath);
    expect(findProjectAssetPathByOriginalUrl("project-a", "https://cdn.example/missing.mp4")).toBeNull();
  });
});
