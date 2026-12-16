import { describe, expect, it } from "vitest";
import { resolveNodeVisualSize } from "./nodeSizing";
import { CARD_FIXED_WIDTH } from "./nodeSizing";

// 回归：连线「连不上」的根因是锚点用名义 node.size，而卡片类实际按固定宽渲染。
// resolveNodeVisualSize 必须返回**真实渲染尺寸**，让连线锚点落在节点框上而非框外空中。
const node = (over: Record<string, unknown>) => over as Parameters<typeof resolveNodeVisualSize>[0];

describe("resolveNodeVisualSize — 真实渲染尺寸（连线锚点单一真相源）", () => {
  const portrait = {
    kind: 'image', categoryId: 'shots', size: { width: 340, height: 520 },
    result: { type: 'image', url: 'asset://portrait' },
    meta: { imageWidth: 1080, imageHeight: 1920, previewHeight: 520 },
  };

  it.each(['image', 'asset'])('fits saved portrait previews to the image for %s nodes', (kind) => {
    expect(resolveNodeVisualSize(node({ ...portrait, kind }))).toEqual({ width: 292.5, height: 520 });
  });

  it('preserves very tall and very wide image proportions even outside the generic minimum size', () => {
    for (const [width, height] of [[1, 4], [12, 1]]) {
      const size = resolveNodeVisualSize(node({ ...portrait, meta: { imageWidth: width, imageHeight: height } }));
      expect(size.width / size.height).toBeCloseTo(width / height);
      expect(size.width).toBeLessThanOrEqual(680);
      expect(size.height).toBeLessThanOrEqual(520);
    }
  });

  it('fits a replacement inside the size limits without overwriting a user resize', () => {
    const manual = { ...portrait, size: { width: 400, height: 300 }, meta: { ...portrait.meta, previewHeight: 290, userResized: true } };
    expect(resolveNodeVisualSize(node(manual))).toEqual({ width: 292.5, height: 520 });
    expect(resolveNodeVisualSize(node({ ...manual, result: { ...portrait.result, width: 1600, height: 900 } })))
      .toEqual({ width: 400, height: 225 });
    expect(manual.size).toEqual({ width: 400, height: 300 });
    expect(manual.meta.previewHeight).toBe(290);
  });

  it('retains the saved preview height for split tiles', () => {
    for (const previewHeight of [520, 604]) {
      const split = { ...portrait, meta: { ...portrait.meta, previewHeight, source: 'image-grid-split-2x2' } };
      expect(resolveNodeVisualSize(node(split))).toEqual({ width: 340, height: previewHeight });
    }
  });

  it.each(['scene', 'cast', 'prop'])('fits %s cards to actual image geometry, including portrait and wide images', (categoryId) => {
    for (const [width, height] of [[1600, 900], [900, 1600], [3000, 800]]) {
      const size = resolveNodeVisualSize(node({
        kind: 'image', categoryId, size: { width: 340, height: 280 },
        result: { type: 'image', url: 'asset://image' },
        meta: { ratio: '1:1', imageWidth: width, imageHeight: height, previewHeight: 280 },
      }));
      expect(size.width / size.height).toBeCloseTo(width / height, 6);
      expect(size.height).toBeLessThanOrEqual(520);
    }
  });

  it('uses selected aspect before metadata arrives and respects the width after manual resizing', () => {
    const pending = node({ kind: 'image', categoryId: 'scene', size: { width: 340, height: 280 }, meta: { ratio: '16:9' } });
    expect(resolveNodeVisualSize(pending)).toEqual({ width: 320, height: 180 });
    const resized = node({ ...pending, size: { width: 600, height: 300 }, result: { type: 'image', url: 'asset://image' },
      meta: { userResized: true, imageWidth: 1600, imageHeight: 900 } });
    expect(resolveNodeVisualSize(resized)).toEqual({ width: 600, height: 337.5 });
  });
  it('keeps Markdown controls visible even for previously saved tiny nodes', () => {
    expect(resolveNodeVisualSize(node({ kind: 'text', size: { width: 240, height: 120 }, meta: { markdownPromptOptions: [] } })))
      .toEqual({ width: 380, height: 260 });
    expect(resolveNodeVisualSize(node({ kind: 'text', size: { width: 600, height: 700 }, meta: { markdownPromptOptions: [] } })))
      .toEqual({ width: 600, height: 700 });
  });
  it("character-card：名义 size.width=300 但实渲固定宽 200（本次根因）", () => {
    const v = resolveNodeVisualSize(node({ kind: "character", size: { width: 300, height: 190 } }));
    expect(v.width).toBe(200);
    expect(v.width).toBe(CARD_FIXED_WIDTH["character-card"]);
    // 名义 300 与实渲 200 差 100px ⇒ 旧锚点（用 size.width）让连线从节点右侧 100px 外起笔。
    expect(v.width).not.toBe(300);
  });

  it("scene-card 固定宽 320；旧音频节点统一恢复为长条足迹", () => {
    expect(resolveNodeVisualSize(node({ kind: "scene", size: { width: 300, height: 190 } })).width).toBe(320);
    const audio = resolveNodeVisualSize(node({ kind: "audio", size: { width: 300, height: 190 } }));
    expect(audio).toEqual({ width: 520, height: 88 });
    expect(resolveNodeVisualSize(node({ kind: 'asset', size: { width: 240, height: 240 }, result: { type: 'audio' } }))).toEqual(audio);
  });

  it("非卡片节点（无 size）回退到默认宽，不被卡片固定宽影响", () => {
    // image 在 shots（无 categoryId 信号）→ 非卡片；无 size 时按 max(minWidth, 默认宽)
    const v = resolveNodeVisualSize(node({ kind: "image", size: { width: 340, height: 280 } }));
    expect(v.width).toBe(340); // 非卡片不套固定宽，沿用 size.width
  });

  it("已存 meta.previewHeight 的卡片：高用 previewHeight（与渲染一致），宽仍固定", () => {
    const v = resolveNodeVisualSize(
      node({ kind: "character", size: { width: 300, height: 190 }, meta: { previewHeight: 260 } }),
    );
    expect(v.width).toBe(200);
    expect(v.height).toBe(260);
  });

  it("媒体节点高用实渲 previewHeight 而非名义 size.height（连线终点落空的真因）", () => {
    // video 镜头节点名义 size.height=340，但按比例实渲更矮（meta.previewHeight=236）。
    // 连线终点必须锚到 236（端口真实位置），否则落在节点下方 52px 处＝「线条没连上」。
    const v = resolveNodeVisualSize(
      node({ kind: "video", categoryId: "shots", renderKind: "shot-frame", size: { width: 420, height: 340 }, meta: { previewHeight: 236 } }),
    );
    expect(v.height).toBe(236);
    expect(v.height).not.toBe(340);
  });
});
