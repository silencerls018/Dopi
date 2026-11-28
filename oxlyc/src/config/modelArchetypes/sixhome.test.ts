// 6home 档案：**13 个模型各自是独立模型行**（对齐官网——官网「模型」下拉里就是这 13 个），
// 档案按模型特化（参数档位 + 实际发请求的 modelKey），变体轴退役。
//
// 三条不变量：
//   ① 模型下拉里是 13 行、互不合并（canonicalModelId 各自独立，不被其他家的同名模型吞掉）。
//   ② 选中哪一行 = 该模型的参数档位 + 发请求的 modelKey（UI 与发送同一份来源）。
//   ③ 旧节点（钉伪模型行 'sixhome'）迁到用户当初选的那一行，不丢选择。
import { describe, it, expect } from "vitest";
import { getArchetypeById, resolveArchetypeForModel } from "./index";
import { SIXHOME_VIDEO_ARCHETYPE, sixhomeLegacyModelKey, sixhomeLegacyModelPatch, sixhomeVideoArchetype } from "./sixhome";
import { SIXHOME_CATALOG_MODELS } from "../../../electron/catalog/sixhomeVendor";
import { SIXHOME_MODELS } from "../../../electron/catalog/sixhomeContract";
import { toCatalogModelOptions } from "../modelOptionMappers";
import { dedupeModelOptions } from "../modelIdentity";
import { buildArchetypeInputParams } from "../../workbench/generationCanvas/nodes/controls/archetypeMeta";

const catalogRows = SIXHOME_CATALOG_MODELS.map((m) => ({
  modelKey: m.modelKey,
  vendorKey: "sixhome",
  modelAlias: null,
  labelZh: m.labelZh,
  kind: "video" as const,
  enabled: true,
  meta: { archetypeId: m.archetypeId, canonicalModelId: m.canonicalModelId },
}));

describe("6home 档案 — 13 个模型各自成行（变体轴退役）", () => {
  it("catalog 种 13 行：modelKey = 线上 modelKey，显示名 = 线上显示名", () => {
    expect(SIXHOME_CATALOG_MODELS).toHaveLength(13);
    expect(SIXHOME_CATALOG_MODELS.map((m) => m.modelKey)).toEqual(SIXHOME_MODELS.map((m) => m.modelKey));
    expect(SIXHOME_CATALOG_MODELS.map((m) => m.labelZh)).toEqual(SIXHOME_MODELS.map((m) => m.name));
  });

  it("模型下拉里是 13 行、互不合并（canonicalModelId 各自独立）", () => {
    const options = toCatalogModelOptions(catalogRows);
    const deduped = dedupeModelOptions(options);
    expect(deduped).toHaveLength(13);
    expect(deduped.map((m) => m.label)).toEqual(SIXHOME_MODELS.map((m) => m.name));
  });

  it("不与其他家的同名模型合并成「N 家」（否则选了模型却发到别家）", () => {
    const other = {
      modelKey: "seedance-2.5",
      vendorKey: "kie",
      modelAlias: null,
      labelZh: "Seedance 2.5",
      kind: "video" as const,
      enabled: true,
      meta: {},
    };
    const deduped = dedupeModelOptions(toCatalogModelOptions([...catalogRows, other]));
    // 6home 的 Seedance 2.5 与别家的 Seedance 2.5 是两条（不是一条 + 「2 家」）。
    expect(deduped).toHaveLength(14);
    expect(deduped.filter((m) => m.label === "Seedance 2.5")).toHaveLength(2);
  });

  it("档案没有变体轴（变体只出现在高级设置里，不是模型选择的地方）", () => {
    expect(getArchetypeById("sixhome-video")?.variants ?? []).toEqual([]);
    expect(SIXHOME_VIDEO_ARCHETYPE.variants ?? []).toEqual([]);
  });
});

describe("6home 档案 — 按模型特化（参数档位 + 发请求的 modelKey）", () => {
  it("解析层：vendorKey=sixhome 时按 modelKey 特化（即使 meta 显式指向档案 id）", () => {
    const arch = resolveArchetypeForModel({
      modelKey: "veo-3.1",
      vendorKey: "sixhome",
      meta: { archetypeId: "sixhome-video" },
    });
    expect(arch?.id).toBe("sixhome-video");
    expect(arch?.modes[0].modelEnum).toBe("veo-3.1");
  });

  it("节点丢了 vendor 只剩档案 id 时也按模型特化（不退回默认模型、发错 modelKey）", () => {
    const arch = resolveArchetypeForModel({ modelKey: "kling-o3-pro", meta: { archetypeId: "sixhome-video" } });
    expect(arch?.modes[0].modelEnum).toBe("kling-o3-pro");
  });

  it("分辨率按模型收窄到线上真实支持的集合", () => {
    const resolutionOf = (modelKey: string) =>
      sixhomeVideoArchetype(modelKey).modes[0].params.find((p) => p.key === "resolution")!.options.map((o) => o.value);
    expect(resolutionOf("seedance-2.5")).toEqual(["480p", "720p"]);
    expect(resolutionOf("v6")).toEqual(["360p", "540p", "720p", "1080p"]);
  });

  it("时长逐个列线上给的值（Veo 3.1 只有 4/6/8 秒，不放连号 5/7）", () => {
    const durationOf = (modelKey: string) =>
      sixhomeVideoArchetype(modelKey).modes[0].params.find((p) => p.key === "duration")!.options.map((o) => o.value);
    expect(durationOf("veo-3.1")).toEqual([4, 6, 8]);
    expect(durationOf("seedance-2.5")).toEqual([4, 5, 6, 7, 8, 9, 10, 11, 12, 13, 14, 15, 16, 17, 18, 19, 20, 21, 22, 23, 24, 25, 26, 27, 28, 29, 30]);
  });

  it("发请求的 modelKey 来自该模型的 modelEnum（不是变体轴、不是档案默认值）", () => {
    const input = buildArchetypeInputParams({}, sixhomeVideoArchetype("kling-o3-pro"), {});
    expect(input.model).toBe("kling-o3-pro");
  });

  it("认不出的 modelKey 回落到线上默认档（与通道层兜底一致）", () => {
    expect(sixhomeVideoArchetype("not-a-model").modes[0].modelEnum).toBe("seedance-2.0-standard");
  });

  it("13 个模型的档案形状一致（槽位/@标签/参数键），只有档位不同", () => {
    const shapes = SIXHOME_MODELS.map((model) => {
      const mode = sixhomeVideoArchetype(model.modelKey).modes[0];
      return {
        slots: mode.slots.map((s) => `${s.kind}:${s.min}-${s.max}`),
        params: mode.params.map((p) => p.key),
      };
    });
    expect(new Set(shapes.map((s) => JSON.stringify(s))).size).toBe(1);
    expect(shapes[0].params).toEqual(["resolution", "aspect_ratio", "duration", "generate_audio", "multi_camera", "count"]);
  });
});

describe("6home 存量节点迁移（伪模型行 → 对应模型行）", () => {
  it("旧节点（modelKey='sixhome' + 变体 id）→ 落到用户当初选的那一行", () => {
    expect(sixhomeLegacyModelKey({ modelKey: "sixhome", archetype: { id: "sixhome-video", variantId: "seedance-2.5" } })).toBe("seedance-2.5");
  });

  it("旧节点没有变体信息 → 落线上默认档", () => {
    expect(sixhomeLegacyModelKey({ modelKey: "sixhome" })).toBe("seedance-2.0-standard");
  });

  it("不是 6home 的节点不动", () => {
    expect(sixhomeLegacyModelKey({ modelKey: "seedance-2" })).toBeNull();
    expect(sixhomeLegacyModelKey(null)).toBeNull();
  });

  it("迁移补丁写回模型身份与档案（不留变体轴的 variantId）", () => {
    const options = toCatalogModelOptions(catalogRows);
    const patch = sixhomeLegacyModelPatch({ modelKey: "sixhome", archetype: { id: "sixhome-video", variantId: "kling-3.0-pro" } }, options);
    expect(patch).toMatchObject({
      modelKey: "kling-3.0-pro",
      modelVendor: "sixhome",
      vendor: "sixhome",
      modelLabel: "Kling 3.0 Pro",
    });
    expect((patch?.archetype as { variantId?: unknown }).variantId).toBeUndefined();
  });

  it("目录里还没有对应模型行 → 不迁（等目录刷新后再迁），绝不瞎换成第一个", () => {
    expect(sixhomeLegacyModelPatch({ modelKey: "sixhome" }, [])).toBeNull();
  });
});
