import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { findLoraFiles, loraPreviewPath, loraRoots } from "./loraLibrary";

const temporary: string[] = [];
afterEach(() => {
  for (const dir of temporary.splice(0)) fs.rmSync(dir, { recursive: true, force: true });
});
function fixture() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "cthink-lora-"));
  temporary.push(dir);
  return dir;
}

describe("native SimpAI LoRA library compatibility", () => {
  it("resolves configured relative and absolute model roots from the Web configuration", () => {
    const root = fixture();
    const install = path.join(root, "SimpAI_win_dev");
    fs.mkdirSync(path.join(root, "users"), { recursive: true });
    const absolute = path.join(root, "中文模型");
    fs.writeFileSync(
      path.join(root, "users/config.txt"),
      JSON.stringify([{ path_loras: ["../../shared/loras", absolute] }]),
    );
    expect(loraRoots(install)).toContain(path.join(root, "shared/loras"));
    expect(loraRoots(install)).toContain(absolute);
  });
  it("finds nested models with either slash style and rejects traversal", () => {
    const root = fixture();
    fs.mkdirSync(path.join(root, "人物"));
    fs.writeFileSync(path.join(root, "人物/Ink.safetensors"), "");
    const names = ["人物\\Ink.safetensors", "人物/Ink.safetensors", "../outside.safetensors", "Ink.safetensors"];
    const files = findLoraFiles([root], names);
    expect(files.size).toBe(3);
    expect(files.get(names[0])).toBe(path.join(root, "人物/Ink.safetensors"));
    expect(files.has(names[2])).toBe(false);
  });
  it("prefers a sibling preview, then supports the original Web parent-directory fallback", () => {
    const root = fixture();
    fs.mkdirSync(path.join(root, "nested"));
    const model = path.join(root, "nested/ink.safetensors");
    fs.writeFileSync(path.join(root, "ink.webp"), "");
    expect(loraPreviewPath(model)).toBe(path.join(root, "ink.webp"));
    fs.writeFileSync(path.join(root, "nested/ink.png"), "");
    expect(loraPreviewPath(model)).toBe(path.join(root, "nested/ink.png"));
    fs.writeFileSync(path.join(root, "nested/ink.webp"), "");
    expect(loraPreviewPath(model)).toBe(path.join(root, "nested/ink.webp"));
  });
  it("matches downloaded .preview covers exactly without overriding original Web covers", () => {
    const root = fixture();
    const model = path.join(root, "明暗.safetensors");
    fs.writeFileSync(path.join(root, "450x_auto__so.webp"), "");
    expect(loraPreviewPath(model)).toBeUndefined();
    fs.writeFileSync(path.join(root, "明暗.preview.webp"), "");
    expect(loraPreviewPath(model)).toBe(path.join(root, "明暗.preview.webp"));
    fs.writeFileSync(path.join(root, "明暗.png"), "");
    expect(loraPreviewPath(model)).toBe(path.join(root, "明暗.png"));
  });
});
