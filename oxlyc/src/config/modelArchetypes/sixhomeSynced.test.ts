import { describe, expect, it } from "vitest";
import { buildSixhomeSubmitForm } from "../../../electron/catalog/sixhomeContract";
import { buildSixhomeImageSubmitForm, sixhomeImageSubmissionModel } from "../../../electron/catalog/sixhomeImageContract";
import { normalizeSixhomeModel, sixhomeVideoSubmissionModel, syncedSixhomeModel } from "../../../electron/catalog/sixhomeModels";
import { buildArchetypeInputParams } from "../../workbench/generationCanvas/nodes/controls/archetypeMeta";
import { toCatalogModelOptions } from "../modelOptionMappers";
import { resolveArchetypeForModel } from "./index";

const video = {
  modelKey: "fixture-seedance-2.6", name: "Seedance 2.6", qualities: ["720p", "1080p", "2160p"],
  aspectRatios: ["16:9", "4:3", "1:1", "3:4", "9:16", "21:9"], imageCap: 30,
  durations: Array.from({ length: 27 }, (_, i) => i + 4),
};
const image = { modelKey: "fixture-image", name: "New Image", qualities: ["1440p"], aspectRatios: ["3:4"], detailLevels: ["high"] };

describe("6home 官网同步到画布和提交表单", () => {
  it("视频下拉和表单使用同一个上游键，旧节点残留的默认模型不会覆盖选择", () => {
    const sixhomeModel = normalizeSixhomeModel("video", video);
    const row = {
      vendorKey: "sixhome", modelKey: video.modelKey, labelZh: video.name, enabled: true, kind: "video" as const,
      modelAlias: null, meta: { sixhomeModel, archetypeId: "sixhome-video", canonicalModelId: "sixhome/" + video.modelKey },
    };
    const [option] = toCatalogModelOptions([row]);
    expect(option.label).toBe(video.name);
    const arch = resolveArchetypeForModel({ vendorKey: option.vendor, modelKey: option.modelKey, meta: option.meta })!;
    expect(arch.modes[0].slots.find(s => s.kind === "image_ref")?.max).toBe(30);
    expect(arch.modes[0].params.find(p => p.key === "duration")?.options.map(o => o.value)).toEqual(video.durations);
    expect(buildArchetypeInputParams({}, arch, {}).model).toBe(video.modelKey);
    const model = sixhomeVideoSubmissionModel(row, "seedance-2.0-standard");
    const form = buildSixhomeSubmitForm({
      prompt: "example", modelKey: model.modelKey, quality: "2160p", aspectRatio: "9:16", duration: 30,
      referenceFileIds: [], audioFileIds: [], generateAudio: true, multiCamera: false, renderCount: 1,
    }, model);
    expect(form).toMatchObject({ modelKey: video.modelKey, quality: "2160p", duration: "30", aspectRatio: "9:16" });
  });

  it("生图使用官网档位，正确区分文生图和带参考图模式", () => {
    const meta = { sixhomeModel: normalizeSixhomeModel("image", image) };
    const arch = resolveArchetypeForModel({ vendorKey: "sixhome", modelKey: image.modelKey, meta })!;
    expect(arch.modes.map(mode => mode.transportTaskKind)).toEqual(["text_to_image", "image_edit"]);
    const model = syncedSixhomeModel(image.modelKey, meta);
    if (model?.kind !== "image") throw new Error("missing synced image");
    const selected = sixhomeImageSubmissionModel(image.modelKey, "gpt-image-2.0", model);
    expect(buildSixhomeImageSubmitForm({
      prompt: "test", modelKey: image.modelKey, aspectRatio: "3:4", quality: "1440p",
      referenceFileIds: [], imageCount: 1, detailLevel: "high",
    }, selected)).toMatchObject({ modelKey: image.modelKey, detailLevel: "high", quality: "1440p" });
  });

  it("内置行也会更新官网新增的分辨率和参考图上限", () => {
    const data = { ...video, modelKey: "seedance-2.0-standard", imageCap: 9 };
    const meta = { sixhomeModel: normalizeSixhomeModel("video", data) };
    const arch = resolveArchetypeForModel({ vendorKey: "sixhome", modelKey: data.modelKey, meta })!;
    expect(arch.modes[0].slots[0].max).toBe(9);
    expect(arch.modes[0].params.find(p => p.key === "resolution")?.options.map(o => o.value)).toEqual(data.qualities);
    expect(sixhomeVideoSubmissionModel({ modelKey: data.modelKey, meta }, "v6").qualities).toEqual(data.qualities);
  });

  it("不完整或不属于该行的模型不能悄悄切换到默认付费模型", () => {
    expect(normalizeSixhomeModel("video", { ...video, durations: [] })).toBeNull();
    expect(normalizeSixhomeModel("image", { ...image, qualities: [] })).toBeNull();
    const meta = { sixhomeModel: normalizeSixhomeModel("video", video) };
    expect(() => sixhomeVideoSubmissionModel({ modelKey: "unknown", meta }, "v6")).toThrow("未识别");
    expect(() => sixhomeImageSubmissionModel("unknown", "gpt-image-2.0")).toThrow("未识别");
  });
});
