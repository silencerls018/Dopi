import { describe, it, expect } from "vitest";
import type { ModelCatalogModelDto } from "../workbench/api/modelCatalogApi";
import { parseModelParameterControls } from "./modelCatalogMeta";
import { toCatalogModelOptions } from "./useModelOptions";
import { dedupeModelOptions } from "./modelIdentity";
import { resolveArchetypeForModel } from "./modelArchetypes";
import draftDetail from "../../electron/catalog/fixtures/libtv-seedance25-draft.json";

// 渲染层接线：toCatalogModelOptions 对「认得的模型」把档案控件注入 meta.parameterControls，
// 现有渲染路径(parseModelParameterControls)不变就能渲染档案控件。供应商无关；认不出不注入。

function model(partial: Partial<ModelCatalogModelDto>): ModelCatalogModelDto {
  return { modelKey: "", vendorKey: "v", modelAlias: null, labelZh: "L", kind: "video", enabled: true, ...partial } as ModelCatalogModelDto;
}

describe("toCatalogModelOptions — 认得的模型注入内置档案控件", () => {
  it("Seedance（仅靠 modelKey 身份命中、无 meta）→ 渲染出档案的 比例/清晰度/时长/音频", () => {
    const [opt] = toCatalogModelOptions([model({ modelKey: "bytedance/seedance-2" })]);
    const controls = parseModelParameterControls(opt.meta);
    expect(controls.map((c) => c.key)).toEqual(["resolution", "aspect_ratio", "duration", "generate_audio"]);
    const resolution = controls.find((c) => c.key === "resolution");
    expect(resolution?.options.map((o) => o.value)).toEqual(["480p", "720p", "1080p", "4k"]);
    expect(resolution?.defaultValue).toBe("720p");
  });

  it("供应商无关：经任意中转站接入(不同 vendorKey)同样注入", () => {
    const [opt] = toCatalogModelOptions([model({ modelKey: "seedance-2", vendorKey: "my-own-relay" })]);
    expect(parseModelParameterControls(opt.meta).map((c) => c.key)).toEqual([
      "resolution",
      "aspect_ratio",
      "duration",
      "generate_audio",
    ]);
  });

  it("认不出的模型 → meta 不被注入（走现有通用解析，无控件）", () => {
    const [opt] = toCatalogModelOptions([model({ modelKey: "acme/unknown-video" })]);
    expect(parseModelParameterControls(opt.meta)).toEqual([]);
  });
  it("LibTV 样片与正式模型分别显示，样片使用官方 480P 单条参数", () => {
    const options = toCatalogModelOptions([
      model({ modelKey: "star-video2.5", vendorKey: "libtv-live", labelZh: "LibTV · Seedance 2.5", meta: { archetypeId: "libtv-seedance-25" } }),
      model({ modelKey: draftDetail.modelKey, vendorKey: "libtv-live", labelZh: `LibTV · ${draftDetail.schema.modelName}`, meta: { libtvSchema: { ...draftDetail.schema, modality: draftDetail.modality } } }),
    ]);
    expect(dedupeModelOptions(options).map(option => option.label)).toEqual(["LibTV · Seedance 2.5", "LibTV · Seedance 2.5（样片模式）"]);
    const controls = parseModelParameterControls(options[1].meta);
    expect(controls.find(control => control.key === "resolution")?.options.map(option => option.value)).toEqual(["480p"]);
    expect(controls.find(control => control.key === "count")?.options.map(option => option.value)).toEqual([1]);
    const archetype = resolveArchetypeForModel({ modelKey: options[1].modelKey, vendorKey: options[1].vendor, meta: options[1].meta });
    expect(archetype?.modes.map(mode => mode.id)).toContain("multimodal");
    expect(archetype?.modes.some(mode => mode.fixedParams?.modeType === "videoExtend2video")).toBe(false);
  });
});
