import { describe, expect, it } from "vitest";
import { resolveNodeRenderKind, isCardRenderKind } from "./resolveRenderKind";

const node = (over: { kind: string; renderKind?: string; categoryId?: string }) =>
  over as Parameters<typeof resolveNodeRenderKind>[0];

describe("resolveNodeRenderKind — 渲染分发优先级（kind > categoryId）", () => {
  it("角色/场景卡落 shots 分类（拆镜头拍板 A）仍长成卡，不退化成普通图", () => {
    expect(resolveNodeRenderKind(node({ kind: "character", categoryId: "shots" }))).toBe("character-card");
    expect(resolveNodeRenderKind(node({ kind: "scene", categoryId: "shots" }))).toBe("scene-card");
  });

  it("声音节点任意分类都按 kind → audio-strip", () => {
    expect(resolveNodeRenderKind(node({ kind: "audio", categoryId: "shots" }))).toBe("audio-strip");
  });

  it("在声音分类里新增的图片/视频/3D 节点不再被渲染成音频条（用户反馈：图片/视频/3D 节点样式和声音一样）", () => {
    expect(resolveNodeRenderKind(node({ kind: "image", categoryId: "audio" }))).toBeUndefined();
    expect(resolveNodeRenderKind(node({ kind: "video", categoryId: "audio" }))).toBeUndefined();
    expect(resolveNodeRenderKind(node({ kind: "model3d", categoryId: "audio" }))).toBeUndefined();
    expect(resolveNodeRenderKind(node({ kind: "scene3d", categoryId: "audio" }))).toBeUndefined();
    // 声音 kind 仍保持 audio-strip
    expect(resolveNodeRenderKind(node({ kind: "audio", categoryId: "audio" }))).toBe("audio-strip");
  });

  it("无音频结果的素材节点走媒体预览（即便落 cast/scene 分类）", () => {
    expect(resolveNodeRenderKind(node({ kind: "asset", categoryId: "cast" }))).toBeUndefined();
  });

  it.each(['shots', 'cast', 'scene', 'audio'])("音频素材在 %s 分类按结果显示播放器，包括已保存的分轨节点", categoryId => {
    const restored = JSON.parse(JSON.stringify({ kind: 'asset', categoryId, renderKind: 'shot-frame',
      result: { type: 'audio', url: 'oxlyc-local://asset/p/audio/vocals.mp3' } }));
    expect(resolveNodeRenderKind(restored)).toBe('audio-strip');
    expect(resolveNodeRenderKind({ ...restored, result: { type: 'image' } })).toBeUndefined();
    expect(resolveNodeRenderKind({ ...restored, result: { type: 'video' } })).toBeUndefined();
  });

  it("kind 专属卡压过存量脏显式值——V51→V60 曾把 shots 默认 shot-frame 盖章到画板/角色节点，画板『打开』入口消失（2026-07-29 真机复现）", () => {
    expect(resolveNodeRenderKind(node({ kind: "whiteboard", renderKind: "shot-frame", categoryId: "shots" }))).toBe("whiteboard-card");
    expect(resolveNodeRenderKind(node({ kind: "character", renderKind: "shot-frame" }))).toBe("character-card");
    expect(resolveNodeRenderKind(node({ kind: "audio", renderKind: "shot-frame" }))).toBe("audio-strip");
  });

  it("无专属卡的 kind 显式 renderKind 仍然生效（image 显式 shot-frame → 媒体预览）", () => {
    expect(resolveNodeRenderKind(node({ kind: "image", renderKind: "shot-frame", categoryId: "prop" }))).toBe("shot-frame");
  });

  it("无 kind 信号时按 categoryId 兜底（prop 分类的 image → prop-card）", () => {
    expect(resolveNodeRenderKind(node({ kind: "image", categoryId: "prop" }))).toBe("prop-card");
    expect(resolveNodeRenderKind(node({ kind: "image", categoryId: "cast" }))).toBe("character-card");
  });

  it("普通镜头（image/video 在 shots）不走卡片", () => {
    expect(resolveNodeRenderKind(node({ kind: "image", categoryId: "shots" }))).toBeUndefined();
    expect(isCardRenderKind(resolveNodeRenderKind(node({ kind: "video", categoryId: "shots" })))).toBe(false);
  });
});
