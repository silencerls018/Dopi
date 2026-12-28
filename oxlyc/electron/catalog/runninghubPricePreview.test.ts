import { beforeEach, describe, expect, it, vi } from "vitest";
import { readCatalog } from "./catalogStore";
import { hardenedFetch } from "../hardenedFetch";
import type { TaskRequest } from "../runtime";
import { runningHubPricePreview } from "./runninghubPricePreview";
import { runningHubCredentialIdentity } from "./runninghubAccess";
import { RUNNINGHUB_VENDOR_SEED } from "./runninghubShared";
import { RUNNINGHUB_IMAGE_CURATED_MAPPINGS, RUNNINGHUB_IMAGE_CURATED_MODELS } from "./runninghubImages";
import { RUNNINGHUB_VIDEO_CURATED_MAPPINGS, RUNNINGHUB_VIDEO_CURATED_MODELS } from "./runninghubVideos";
import { compileRunningHubEndpoint } from "./runninghubSchema";
import { CURRENT_CATALOG_VERSION, type CatalogState } from "./types";

vi.mock("electron", () => ({ safeStorage: {} }));
vi.mock("./catalogStore", () => ({ readCatalog: vi.fn() }));
vi.mock("../hardenedFetch", () => ({ hardenedFetch: vi.fn() }));

const common = { vendorKey: "runninghub", enabled: true, createdAt: "", updatedAt: "" };
const mappings = [
  ...RUNNINGHUB_IMAGE_CURATED_MAPPINGS,
  ...RUNNINGHUB_VIDEO_CURATED_MAPPINGS,
];
const image: TaskRequest = {
  kind: "text_to_image",
  prompt: "private draft",
  negativePrompt: "excluded",
  extras: { modelKey: "seedream-v4.5" },
};
const price = {
  errorCode: "",
  errorMessage: "",
  estimatedPrice: 0.08,
  currency: "CNY",
  freeLimit: false,
  isFreeThisCall: false,
};
function reply(payload: unknown, status = 200) {
  return {
    status,
    bytes: Buffer.from(JSON.stringify(payload)),
    contentType: "application/json",
    truncated: false,
    finalUrl: "",
  };
}

let state: CatalogState;
beforeEach(() => {
  const models = [
    ...RUNNINGHUB_IMAGE_CURATED_MODELS,
    ...RUNNINGHUB_VIDEO_CURATED_MODELS,
  ];
  state = {
    version: CURRENT_CATALOG_VERSION,
    vendors: [{ ...common, ...RUNNINGHUB_VENDOR_SEED, enabled: true, baseUrlHint: RUNNINGHUB_VENDOR_SEED.baseUrl }],
    models: models.map((row) => ({ ...common, ...row, meta: { archetypeId: row.archetypeId } })),
    mappings: mappings.map((row) => structuredClone({ ...common, ...row })),
    apiKeysByVendor: { runninghub: { ...common, apiKey: "fake-key", enc: "plain" } },
  };
  vi.mocked(readCatalog).mockReset().mockReturnValue(state);
  vi.mocked(hardenedFetch).mockReset().mockResolvedValue(reply(price));
});

describe("RunningHub preflight prices, never generation", () => {
  it.each([
    ["1:2", "2k", 1456, 2912],
    ["9:21", "2K", 1344, 3136],
    ["1:2", "4K", 2896, 5792],
    ["9:21", "4k", 2640, 6160],
  ])("quotes Seedream %s at %s using only computed pixels", async (aspect_ratio, resolution, width, height) => {
    const extras = { ...image.extras, aspect_ratio, resolution, width: "private", height: -1 };
    expect(await runningHubPricePreview({ ...image, extras })).toEqual({ amount: 0.08, unit: "CNY" });
    expect(vi.mocked(hardenedFetch).mock.calls[0][1]?.body).toEqual({ prompt: "A blue sky", width, height });
  });

  it("uses the same computed dimensions on synced Seedream endpoints without exposing arbitrary fields", async () => {
    const endpoint = compileRunningHubEndpoint({
      endpoint: "seedream-v4.5/text-to-image",
      output_type: "image",
      params: [
        { fieldKey: "prompt", type: "STRING", required: true },
        { fieldKey: "resolution", type: "LIST", options: [{ value: "2k" }, { value: "4k" }], defaultValue: "2k" },
        { fieldKey: "watermark", type: "BOOLEAN", defaultValue: false },
      ],
    })!;
    const modelKey = "synced";
    const runninghubSchema = { version: 1, modelKey, endpoints: [endpoint] };
    state.models = [{ ...common, modelKey, kind: "image", labelZh: "Seedream", meta: { runninghubSchema } }];
    state.mappings = [{ ...common, modelKey, id: "saved", name: "demo", taskKind: "text_to_image", create: endpoint.create }];
    expect(await runningHubPricePreview({ ...image, extras: { modelKey, aspect_ratio: "9:21" } })).toEqual({ amount: 0.08, unit: "CNY" });
    expect(vi.mocked(hardenedFetch).mock.calls[0][1]?.body).toEqual({
      prompt: "A blue sky", width: 1344, height: 3136, watermark: false,
    });
  });

  it("uses only the official read-only endpoint with anonymous prompt and actual defaults", async () => {
    const request = {
      ...image,
      extras: { ...image.extras, projectId: "private-project", grantId: "private-grant", text: "private draft" },
    };
    expect(await runningHubPricePreview(request)).toEqual({ amount: 0.08, unit: "CNY" });
    expect(request.extras).not.toHaveProperty("resolution");
    expect(vi.mocked(hardenedFetch).mock.calls).toHaveLength(1);
    const [url, options] = vi.mocked(hardenedFetch).mock.calls[0];
    expect(url).toBe("https://www.runninghub.cn/openapi/v2/price-preview/seedream-v4.5/text-to-image");
    expect(options).toMatchObject({
      method: "POST",
      allowRedirect: false,
      headers: { Authorization: "Bearer fake-key" },
    });
    expect(options?.body).toEqual({ prompt: "A blue sky", resolution: "2k" });
    expect(JSON.stringify(options)).not.toMatch(/private|excluded/);
  });
  it.each(mappings.filter((row) => row.taskKind.startsWith("text_to_")))(
    "uses the builtin $id request mapping",
    async (row) => {
      expect(
        await runningHubPricePreview({ ...image, kind: row.taskKind, extras: { modelKey: row.modelKey } }),
      ).toEqual({ amount: 0.08, unit: "CNY" });
      expect(vi.mocked(hardenedFetch).mock.calls[0][0]).toBe(
        RUNNINGHUB_VENDOR_SEED.baseUrl + "/price-preview" + row.create.path,
      );
    },
  );
  it("uses the synced registry wire fields and types but never forwards negative text or media", async () => {
    const endpoint = compileRunningHubEndpoint({
      endpoint: "model/video-1.2/text-to-video",
      output_type: "video",
      params: [
        { fieldKey: "prompt", type: "STRING", required: true },
        { fieldKey: "negativePrompt", type: "STRING", required: false },
        { fieldKey: "generateAudio", type: "BOOLEAN", defaultValue: true },
        { fieldKey: "duration", type: "INT", min: 2, max: 10, defaultValue: 5 },
        {
          fieldKey: "resolution",
          type: "LIST",
          options: [{ value: "720p" }, { value: "1080p" }],
          defaultValue: "720p",
        },
      ],
    })!;
    const modelKey = "model/video-1.2";
    const runninghubSchema = { version: 1, modelKey, endpoints: [endpoint] };
    state.models = [{ ...common, modelKey, kind: "video", labelZh: "Test", meta: { runninghubSchema } }];
    state.mappings = [
      { ...common, modelKey, id: "saved", name: "demo", taskKind: "text_to_video", create: endpoint.create },
    ];
    const request: TaskRequest = {
      ...image,
      kind: "text_to_video",
      extras: { modelKey, duration: 8, negativePrompt: "private", generateAudio: false },
    };
    expect(await runningHubPricePreview(request)).toEqual({ amount: 0.08, unit: "CNY" });
    expect(vi.mocked(hardenedFetch).mock.calls[0][1]?.body).toEqual({
      prompt: "A blue sky",
      generateAudio: false,
      resolution: "720p",
      duration: 8,
    });
    expect(await runningHubPricePreview({ ...request, extras: { modelKey, resolution: "private" } })).toBeNull();
    expect(await runningHubPricePreview({ ...request, extras: { modelKey, duration: -1 } })).toBeNull();
    expect(await runningHubPricePreview({ ...request, extras: { modelKey, duration: 100 } })).toBeNull();
    endpoint.mode.params
      .find((control) => control.key === "resolution")!
      .options.push({ value: "https://example.com/private", label: "forged" });
    expect(
      await runningHubPricePreview({ ...request, extras: { modelKey, resolution: "https://example.com/private" } }),
    ).toBeNull();
    expect(hardenedFetch).toHaveBeenCalledTimes(1);
  });
  it("uses free only when this particular invocation is identified as free", async () => {
    vi.mocked(hardenedFetch)
      .mockResolvedValueOnce(reply({ ...price, freeLimit: true, remainingFreeLimitCount: 3 }))
      .mockResolvedValueOnce(
        reply({ ...price, estimatedPrice: 0, freeLimit: true, isFreeThisCall: true, remainingFreeLimitCount: 3 }),
      );
    expect(await runningHubPricePreview(image)).toEqual({ amount: 0.08, unit: "CNY" });
    expect(await runningHubPricePreview(image)).toEqual({ amount: 0, unit: "CNY", free: true, remainingFree: 3 });
  });
  it.each([
    { estimatedPrice: 0 },
    { estimatedPrice: -2 },
    { estimatedPrice: null },
    { estimatedPrice: "0.01" },
    { estimatedPrice: undefined },
    { currency: undefined },
    { currency: "foo" },
    { errorCode: "1014" },
    { errorCode: "AUTH_FAILED" },
    { errorMessage: "error" },
    { code: 403 },
  ])("rejects unavailable or erroneous price %j", async (change) => {
    vi.mocked(hardenedFetch).mockResolvedValueOnce(reply({ ...price, ...change }));
    expect(await runningHubPricePreview(image)).toBeNull();
  });
  it("does not upload or send URLs or attachments, even in optional reference slots", async () => {
    for (const extras of [
      { referenceImages: ["https://example.com/media"] },
      { archetypeInput: { sref: "oxlyc-local://asset/id/name.png" } },
      { referenceVideoUrls: ["https://example.com/video"] },
      { lastFrameUrl: "file:///private.png" },
      { resolution: "https://example.com" },
    ])
      expect(await runningHubPricePreview({ ...image, extras: { ...image.extras, ...extras } })).toBeNull();
    expect(await runningHubPricePreview({ ...image, kind: "image_edit" })).toBeNull();
    expect(hardenedFetch).not.toHaveBeenCalled();
  });
  it("rejects removed keys, disabled access, unsupported hosts and modified mappings", async () => {
    const initial = structuredClone(state);
    for (const change of [
      () => {
        delete state.apiKeysByVendor.runninghub;
      },
      () => {
        state.apiKeysByVendor.runninghub.enabled = false;
      },
      () => {
        state.vendors[0].enabled = false;
      },
      () => {
        state.models[0].enabled = false;
      },
      () => {
        state.mappings[0].enabled = false;
      },
      () => {
        state.vendors[0].meta = {
          runninghubStandardAccess: { status: "denied", credentialIdentity: runningHubCredentialIdentity(state) },
        };
      },
      () => {
        state.vendors[0].baseUrlHint = "https://example.com/openapi/v2";
      },
      () => {
        state.models[0].customCall = { script: "script", updatedAt: "" };
      },
      () => {
        state.mappings[0].create.path = "/../other/text-to-image";
      },
      () => {
        state.mappings[0].create.path = "//example.com/text-to-image";
      },
      () => {
        state.mappings[0].create.path = "/model-name/%2e%2e/text-to-image";
      },
      () => {
        state.mappings[0].create.path = "/other/text-to-image";
      },
      () => {
        state.mappings[0].create.path = "/task/query";
      },
      () => {
        state.mappings[0].create.body = { prompt: "{{request.prompt}}", resolution: "{{user_api_key}}" };
      },
      () => {
        state.mappings[0].create.headers = { Authorization: "Bearer other-key" };
      },
      () => {
        state.mappings[0].create.query = { token: "private" };
      },
    ]) {
      state = structuredClone(initial);
      vi.mocked(readCatalog).mockReturnValue(state);
      change();
      expect(await runningHubPricePreview(image)).toBeNull();
    }
    expect(hardenedFetch).not.toHaveBeenCalled();
  });
  it("discards stale responses and transport errors without retries or credentials in the UI", async () => {
    vi.mocked(hardenedFetch)
      .mockImplementationOnce(async () => {
        state.apiKeysByVendor.runninghub.apiKey = "new-key";
        return reply(price);
      })
      .mockRejectedValueOnce(new Error("Authorization: Bearer fake-key"))
      .mockResolvedValueOnce(reply(price, 401));
    for (let i = 0; i < 3; i++) expect(await runningHubPricePreview(image)).toBeNull();
    expect(hardenedFetch).toHaveBeenCalledTimes(3);
  });
});
