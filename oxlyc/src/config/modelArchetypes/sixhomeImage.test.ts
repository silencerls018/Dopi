// 6home **生图**档案：8 个模型各自是独立模型行（对齐官网「创建生图」的模型下拉），
// 档案按模型特化（分辨率/比例/细节等级 + 实际发请求的 modelKey）。
//
// 三条不变量：
//   ① 模型下拉里是 8 行、互不合并（canonicalModelId 各自独立，不被其他家的同名模型吞掉）。
//   ② 选中哪一行 = 该模型的参数档位 + 发请求的 modelKey（UI 与发送同一份来源）。
//   ③ 6home 供应商下视频与生图两族模型共存 → 解析层必须按 modelKey 分族，别把生图模型套成视频档案。
import { describe, it, expect } from "vitest";
import { getArchetypeById, resolveArchetypeForModel } from "./index";
import { SIXHOME_IMAGE_ARCHETYPE, isSixhomeImageModelKey, sixhomeImageArchetype } from "./sixhomeImage";
import { SIXHOME_IMAGE_CATALOG_MODELS } from "../../../electron/catalog/sixhomeVendor";
import { SIXHOME_IMAGE_MODELS } from "../../../electron/catalog/sixhomeImageContract";
import { toCatalogModelOptions } from "../modelOptionMappers";
import { dedupeModelOptions } from "../modelIdentity";
import { buildArchetypeInputParams } from "../../workbench/generationCanvas/nodes/controls/archetypeMeta";

const catalogRows = SIXHOME_IMAGE_CATALOG_MODELS.map((m) => ({
  modelKey: m.modelKey,
  vendorKey: "sixhome",
  modelAlias: null,
  labelZh: m.labelZh,
  kind: "image" as const,
  enabled: true,
  meta: { archetypeId: m.archetypeId, canonicalModelId: m.canonicalModelId },
}));

describe("6home 生图档案 — 8 个模型各自成行", () => {
  it("catalog 种 8 行：modelKey = 线上 modelKey，显示名 = 线上显示名", () => {
    expect(SIXHOME_IMAGE_CATALOG_MODELS).toHaveLength(8);
    expect(SIXHOME_IMAGE_CATALOG_MODELS.map((m) => m.modelKey)).toEqual(SIXHOME_IMAGE_MODELS.map((m) => m.modelKey));
    expect(SIXHOME_IMAGE_CATALOG_MODELS.map((m) => m.labelZh)).toEqual(SIXHOME_IMAGE_MODELS.map((m) => m.name));
  });

  it("模型下拉里是 8 行、互不合并（canonicalModelId 各自独立）", () => {
    const deduped = dedupeModelOptions(toCatalogModelOptions(catalogRows));
    expect(deduped).toHaveLength(8);
    expect(deduped.map((m) => m.label)).toEqual(SIXHOME_IMAGE_MODELS.map((m) => m.name));
  });

  it("不与其他家的同名模型合并成「N 家」（否则选了模型却发到别家）", () => {
    // 别家的 qwen-image（同一串 modelKey，不同供应商、参数档位也不同）。
    const other = {
      modelKey: "qwen-image",
      vendorKey: "apimart",
      modelAlias: null,
      labelZh: "Qwen Image",
      kind: "image" as const,
      enabled: true,
      meta: {},
    };
    const deduped = dedupeModelOptions(toCatalogModelOptions([...catalogRows, other]));
    expect(deduped.filter((m) => m.label === "Qwen Image")).toHaveLength(2);
  });

  it("档案没有变体轴（变体只出现在高级设置里，不是模型选择的地方）", () => {
    expect(getArchetypeById("sixhome-image")?.variants ?? []).toEqual([]);
    expect(SIXHOME_IMAGE_ARCHETYPE.variants ?? []).toEqual([]);
  });
});

describe("6home 生图档案 — 按模型特化（参数档位 + 发请求的 modelKey）", () => {
  it("解析层：vendorKey=sixhome 且是生图模型 → 生图档案（不是视频档案）", () => {
    const arch = resolveArchetypeForModel({
      modelKey: "gpt-image-2.5-sunburst",
      vendorKey: "sixhome",
      meta: { archetypeId: "sixhome-image" },
    });
    expect(arch?.id).toBe("sixhome-image");
    expect(arch?.kind).toBe("image");
    expect(arch?.modes[0].modelEnum).toBe("gpt-image-2.5-sunburst");
  });

  it("同一供应商下的**视频**模型仍然解析成视频档案（两族模型不串）", () => {
    const arch = resolveArchetypeForModel({
      modelKey: "seedance-2.5",
      vendorKey: "sixhome",
      meta: { archetypeId: "sixhome-video" },
    });
    expect(arch?.id).toBe("sixhome-video");
    expect(arch?.kind).toBe("video");
  });

  it("节点丢了 vendor 只剩档案 id 时也认生图档案（不退回默认模型）", () => {
    const arch = resolveArchetypeForModel({ modelKey: "seedream-5.0-lite", meta: { archetypeId: "sixhome-image" } });
    expect(arch?.id).toBe("sixhome-image");
    expect(arch?.modes[0].modelEnum).toBe("seedream-5.0-lite");
  });

  it("分辨率/比例按模型收窄到线上真实支持的集合", () => {
    const resolutionOf = (modelKey: string) =>
      sixhomeImageArchetype(modelKey).modes[0].params.find((p) => p.key === "resolution")!.options.map((o) => o.value);
    expect(resolutionOf("gpt-image-2.0")).toEqual(["1080p", "1440p", "2160p"]);
    expect(resolutionOf("gemini-3.1-flash")).toEqual(["512p", "1080p", "1440p", "2160p"]);
    expect(resolutionOf("qwen-image")).toEqual(["720p", "1080p"]);
    const ratioOf = (modelKey: string) =>
      sixhomeImageArchetype(modelKey).modes[0].params.find((p) => p.key === "aspect_ratio")!.options.map((o) => o.value);
    expect(ratioOf("kling-image-o3")).toEqual(["16:9", "9:16", "1:1", "4:3", "3:4"]);
    expect(ratioOf("gemini-3.0")[0]).toBe("auto");
  });

  it("细节等级只有支持的模型才有这个控件（线上对其余模型整个隐藏）", () => {
    const hasDetail = (modelKey: string) =>
      sixhomeImageArchetype(modelKey).modes[0].params.some((p) => p.key === "detail_level");
    expect(hasDetail("gpt-image-2.0")).toBe(true);
    expect(hasDetail("gpt-image-2.5-sunburst")).toBe(true);
    expect(hasDetail("gemini-3.1-flash")).toBe(false);
    expect(hasDetail("seedream-5.0-lite")).toBe(false);
    expect(hasDetail("qwen-image")).toBe(false);
    expect(hasDetail("kling-image-o3")).toBe(false);
  });

  it("发请求的 modelKey 来自该模型的 modelEnum", () => {
    const input = buildArchetypeInputParams({}, sixhomeImageArchetype("seedream-5.0-lite"), {});
    expect(input.model).toBe("seedream-5.0-lite");
  });

  it("认不出的 modelKey 回落到线上默认档（与通道层兜底一致）", () => {
    expect(sixhomeImageArchetype("not-a-model").modes[0].modelEnum).toBe("gpt-image-2.0");
  });

  it("两模式：文生图（无参考槽）/ 图生图（image_ref 最多 4 张）", () => {
    const arch = sixhomeImageArchetype("gpt-image-2.0");
    expect(arch.modes.map((m) => m.id)).toEqual(["t2i", "i2i"]);
    expect(arch.modes[0].transportTaskKind).toBe("text_to_image");
    expect(arch.modes[0].slots).toEqual([]);
    expect(arch.modes[1].transportTaskKind).toBe("image_edit");
    expect(arch.modes[1].slots).toHaveLength(1);
    expect(arch.modes[1].slots[0]).toMatchObject({ kind: "image_ref", min: 1, max: 4 });
  });

  it("不声明 mentionLabels（生图页整页没有 @，声明就是假装上游认）", () => {
    expect(sixhomeImageArchetype("gpt-image-2.0").mentionLabels).toBeUndefined();
  });

  it("身份只认档案 id（8 个 modelKey 与别家整串冲突，不能进 patterns）", () => {
    expect(getArchetypeById("sixhome-image")?.identifierPatterns).toEqual(["sixhome-image"]);
    for (const model of SIXHOME_IMAGE_MODELS) {
      expect(getArchetypeById("sixhome-image")?.identifierPatterns).not.toContain(model.modelKey);
    }
  });

  it("isSixhomeImageModelKey 只认 8 个生图 modelKey（视频模型不算）", () => {
    expect(isSixhomeImageModelKey("gpt-image-2.0")).toBe(true);
    expect(isSixhomeImageModelKey("seedance-2.5")).toBe(false);
    expect(isSixhomeImageModelKey("")).toBe(false);
    expect(isSixhomeImageModelKey(null)).toBe(false);
  });
});
