import { describe, expect, it } from "vitest";
import { libtvImageSizing } from "./libtvImageRatios";
import { libtvCliTestUtils, mapLibtvParamsToSchema, normalizeLibtvOutput, projectLibtvPromptReferences, selectLibtvResultUrls } from "./libtvCli";

describe("LibTV reference upload reuse", () => {
  it("reads the existing resource node id from an exact-name lookup", () => {
    expect(libtvCliTestUtils.existingUploadedNodeIdentifier(JSON.stringify({
      count: 1,
      matches: [{ id: "remote-node-1", type: "image", name: "oxlyc-ref-image-aabbcc" }],
    }))).toBe("remote-node-1");
  });

  it("does not treat an empty exact-name lookup as reusable", () => {
    expect(libtvCliTestUtils.existingUploadedNodeIdentifier(JSON.stringify({ count: 0, matches: [] }))).toBeNull();
  });
});

describe("LibTV prompt references", () => {
  const upstream = {
    images: ["image-node-a", "image-node-b"],
    videos: ["video-node-a"],
    audios: ["audio-node-a"],
  };

  it("projects oxlyc media indexes to official connected Node placeholders", () => {
    expect(projectLibtvPromptReferences(
      "@image2 夜晚，动作参考 @Video1，声音参考 @audio1。",
      upstream,
    )).toBe("{{Node image-node-b}} 夜晚，动作参考 {{Node video-node-a}}，声音参考 {{Node audio-node-a}}。");
  });

  it("keeps existing LibTV Node placeholders and ordinary named @ tags unchanged", () => {
    const prompt = "{{Node existing-node}} 与 @高岩，参考 @image1";
    expect(projectLibtvPromptReferences(prompt, upstream)).toBe(
      "{{Node existing-node}} 与 @高岩，参考 {{Node image-node-a}}",
    );
  });

  it("rejects a numbered reference without a matching uploaded node", () => {
    expect(() => projectLibtvPromptReferences("参考 @image3", upstream)).toThrow(
      /@image3.*没有对应的已上传图片素材/,
    );
  });

  it("enforces the selected model's length after expanding the reference, counting Unicode code points", () => {
    const source = "甲🙂 @image1";
    const delivered = "甲🙂 {{Node image-node-a}}";
    const length = [...delivered].length;
    const schema = (maxLength: number) => ({ properties: { prompt: { maxLength } } });
    expect(projectLibtvPromptReferences(source, upstream, schema(length))).toBe(delivered);
    expect(() => projectLibtvPromptReferences(source, upstream, schema(length - 1))).toThrow(`实际提交文本为 ${length} 个字符`);
    expect(projectLibtvPromptReferences(source, upstream, schema(0))).toBe(delivered);
    expect(projectLibtvPromptReferences(source, upstream, {})).toBe(delivered);
  });

  it("does not partially match a two-digit index", () => {
    const images = Array.from({ length: 10 }, (_, index) => `image-node-${index + 1}`);
    expect(projectLibtvPromptReferences("参考 @image10", { ...upstream, images })).toBe(
      "参考 {{Node image-node-10}}",
    );
  });
});

describe("LibTV schema parameter mapping", () => {
  it("uses the model's allowed batch count when the caller omits it", () => {
    expect(mapLibtvParamsToSchema({}, { properties: { count: [4] } }, "image")).toEqual({ count: 4 });
    expect(mapLibtvParamsToSchema({}, { properties: { count: [1, 2, 4] } }, "image")).toEqual({ count: 1 });
  });

  it("rejects an explicit unsupported count instead of silently increasing paid output", () => {
    expect(() => mapLibtvParamsToSchema({ count: 1 }, { properties: { count: [4] } }, "image"))
      .toThrow(/count=1.*4/);
    expect(mapLibtvParamsToSchema({ count: "4" }, { properties: { count: [4] } }, "image")).toEqual({ count: 4 });
  });

  it("honors a valid schema count default without changing a supported explicit count", () => {
    const schema = { properties: { count: { enum: [1, 2, 4], default: 2 } } };
    expect(mapLibtvParamsToSchema({}, schema, "image")).toEqual({ count: 2 });
    expect(mapLibtvParamsToSchema({ count: 4 }, schema, "image")).toEqual({ count: 4 });
  });

  it("视频结果会排除节点详情中的参考 PNG，只留下成品视频", () => {
    const urls = [
      "https://cdn.example/reference-a.png",
      "https://cdn.example/reference-b.png",
      "https://cdn.example/result.mp4",
    ];
    expect(selectLibtvResultUrls(urls, "video")).toEqual(["https://cdn.example/result.mp4"]);
    expect(selectLibtvResultUrls(urls, "image")).toEqual(urls.slice(0, 2));
  });

  it("只有 upload-images 输入 .bin 时返回空，绝不把参考图降级成视频成品", () => {
    expect(selectLibtvResultUrls([
      "https://libtv-res.liblib.art/upload-images/project/reference.bin",
    ], "video")).toEqual([]);
  });

  it("nests settings fields and removes oxlyc-only model metadata", () => {
    const mapped = mapLibtvParamsToSchema(
      {
        quality: "medium",
        resolution: "2K",
        ratio: "16:9",
        modelKey: "lib-image-2",
        modelAlias: "lib-image-2",
        modelLabel: "LibTV · Lib Image",
        imageModel: "lib-image-2",
      },
      {
        properties: {
          quality: { originalField: "quality" },
          resolution: { originalField: "resolution" },
          ratio: { originalField: "ratio" },
        },
        config: { settings: ["quality", "resolution", "ratio"] },
      },
      "image",
    );
    expect(mapped).toEqual({
      settings: {
        quality: "medium",
        resolution: "2K",
        ratio: "16:9",
      },
    });
  });

  it("honors the image mode and omits controls locked by LibTV auto sizing", () => {
    const schema = {
      properties: {
        ratio: { enum: [{ value: "auto" }, "1:2", "9:21"] },
        resolution: { lockedWhen: { ratio: "auto" }, enum: ["2K"] },
        frame_size: { activeWhen: { output_format: "gif" }, enum: ["512x512"] },
        quality: { enum: ["low"] },
      },
      config: { settings: { image2image: ["ratio", "resolution", "quality", "frame_size"] } },
    };
    const settings = { ratio: "auto", resolution: "2K", quality: "low", frame_size: "512x512" };
    expect(mapLibtvParamsToSchema(settings, schema, "image", "image2image"))
      .toEqual({ settings: { ratio: "auto", quality: "low" } });
    for (const ratio of ["1:2", "9:21"]) {
      expect(mapLibtvParamsToSchema({ ...settings, ratio }, schema, "image", "image2image"))
        .toEqual({ settings: { ratio, resolution: "2K", quality: "low" } });
    }
    expect(() => mapLibtvParamsToSchema({ ratio: "6:11" }, schema, "image")).toThrow(/6:11/);
    expect(() => mapLibtvParamsToSchema({ ratio: "auto" }, { properties: { ratio: ["1:1"] } }, "image")).toThrow(/auto/);
  });

  it.each(["1:2", "9:21"])("sends %s as an explicit image ratio even with auto sizing available", (ratio) => {
    const schema = {
      properties: {
        ratio: { enum: [{ value: "auto" }, "16:9"], originalField: "aspect" },
        resolution: { lockedWhen: { ratio: "auto" }, enum: ["2K"] },
        quality: ["low"],
      },
      config: { settings: { text2image: ["ratio", "resolution"], image2image: ["ratio", "resolution"] } },
    };
    expect(libtvImageSizing(schema, ratio)).toMatchObject({ native: false, lockResolution: false });
    expect(libtvImageSizing(schema, "6:11").lockResolution).toBe(true);
    for (const mode of ["text2image", "image2image"]) {
      expect(mapLibtvParamsToSchema({ ratio, resolution: "2K", quality: ratio }, schema, "image", mode))
        .toEqual({ settings: { aspect: ratio, resolution: "2K" } });
    }
    expect(() => mapLibtvParamsToSchema({ ratio }, { properties: {} }, "image")).toThrow(ratio);
    expect(mapLibtvParamsToSchema({ ratio: "21:9" }, schema, "image")).toEqual({});
    expect(mapLibtvParamsToSchema({ ratio }, schema, "video")).toEqual({});
  });

  it("uses the text-to-video settings group and originalField", () => {
    expect(mapLibtvParamsToSchema(
      { duration: 5, ratio: "16:9", unknown: true },
      {
        properties: {
          duration: { originalField: "durationSeconds" },
          ratio: {},
        },
        config: { settings: { text2video: ["duration", "ratio"] } },
      },
      "video",
    )).toEqual({
      settings: {
        durationSeconds: 5,
        ratio: "16:9",
      },
    });
  });

  it("selects settings by the active LibTV video mode", () => {
    expect(mapLibtvParamsToSchema(
      { ratio: "16:9", quality: "high", duration: 8 },
      {
        properties: { ratio: { originalField: "ratio" }, quality: { originalField: "quality" }, duration: { originalField: "duration" } },
        config: { settings: { text2video: ["ratio", "duration"], frames2video: ["quality", "duration"] } },
      },
      "video",
      "frames2video",
    )).toEqual({ settings: { quality: "high", duration: 8 }, ratio: "16:9" });
  });

  it("uses the LibTV advancedSettings object name", () => {
    expect(mapLibtvParamsToSchema(
      { seed: 7 },
      {
        properties: { seed: { originalField: "randomSeed" } },
        config: { advancedSettings: ["seed"] },
      },
      "image",
    )).toEqual({ advancedSettings: { randomSeed: 7 } });
  });

  it("keeps allowed top-level properties at the top level", () => {
    expect(mapLibtvParamsToSchema(
      { count: 2 },
      { properties: { count: { originalField: "count" } }, config: { settings: [] } },
      "image",
    )).toEqual({ count: 2 });
  });

  it("drops stale enum values left by a previously selected LibTV model", () => {
    expect(mapLibtvParamsToSchema(
      { ratio: "21:9", quality: "low" },
      {
        properties: {
          ratio: { originalField: "ratio", enum: ["1:1", "16:9"] },
          quality: { originalField: "quality", enum: [{ value: "auto", displayName: "自适应" }] },
        },
        config: { settings: ["ratio", "quality"] },
      },
      "image",
    )).toEqual({});
  });
});

describe("LibTV result parsing", () => {
  it("拆开连续两段 JSON，只取终态成品，不把 create 段的 imageList 输入扫进结果", () => {
    const input = "https://libtv-res.liblib.art/upload-images/project/reference.bin";
    const output = "[create]\n" + JSON.stringify({
      reactFlowNode: { data: { url: [], params: { imageList: [{ url: input }] } } },
    }) + "\n[done]\n" + JSON.stringify({
      data: { url: ["https://libtv-res.liblib.art/generated/result.mp4"], params: { imageList: [{ url: input }] } },
    });
    expect(normalizeLibtvOutput(output, "").remoteUrls).toEqual([
      "https://libtv-res.liblib.art/generated/result.mp4",
    ]);
  });

  it("returns generated URLs without leaking reference imageList URLs", () => {
    const output = JSON.stringify({ data: { url: ["https://cdn.example/generated.png"], imageList: [{ url: "https://cdn.example/reference.png" }] } });
    expect(normalizeLibtvOutput(output, "").remoteUrls).toEqual(["https://cdn.example/generated.png"]);
  });

  it("recovers every URL from a completed four-image node snapshot", () => {
    const urls = [1, 2, 3, 4].map((index) => `https://libtv-res.liblib.art/generated-${index}.png`);
    const output = JSON.stringify({ data: { url: urls, taskInfo: { loading: false, status: 2, progressPercent: 100 } } });
    expect(normalizeLibtvOutput(output, "").remoteUrls).toEqual(urls);
  });
});
