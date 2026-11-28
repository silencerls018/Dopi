import { describe, expect, it, vi } from "vitest";
import type { Mapping, Model, Vendor } from "../catalog/types";
import type { TaskRequest, TaskResult } from "../runtime";
import type { AdapterModeDraft } from "./types";
import { verifyAdapterMode, type AdapterVerifierDependencies } from "./verifier";

const now = "2026-08-07T00:00:00.000Z";
const vendor: Vendor = {
  key: "example-com",
  name: "Example",
  enabled: false,
  baseUrlHint: "https://api.example.com/v1",
  authType: "bearer",
  createdAt: now,
  updatedAt: now,
};
const model: Model = {
  vendorKey: vendor.key,
  modelKey: "paint-v2",
  labelZh: "Paint V2",
  kind: "image",
  enabled: false,
  createdAt: now,
  updatedAt: now,
};
const mode = (overrides: Partial<AdapterModeDraft> = {}): AdapterModeDraft => ({
  taskKind: "text_to_image",
  create: { method: "POST", path: "/images", body: { prompt: "{{request.prompt}}" } },
  testParams: {},
  sourceUrls: ["https://docs.example.com/api"],
  ...overrides,
});

function result(status: TaskResult["status"], assets: TaskResult["assets"] = []): TaskResult {
  return { id: "task-1", kind: "text_to_image", status, assets, raw: {} };
}

describe("verifyAdapterMode", () => {
  it("verifies text through oxlyc's production streaming path instead of the compiled HTTP candidate", async () => {
    const execute = vi.fn();
    const verifyText = vi.fn().mockResolvedValue({ text: "ready" });

    const verification = await verifyAdapterMode(
      {
        vendor,
        model: { ...model, modelKey: "chat-v1", labelZh: "Chat V1", kind: "text" },
        apiKey: "sk-test",
        mode: mode({
          taskKind: "chat",
          create: { method: "POST", path: "/native/chat", response_mapping: { text: "text" } },
        }),
      },
      { execute, verifyText },
    );

    expect(verification.ok).toBe(true);
    expect(verifyText).toHaveBeenCalledWith(expect.objectContaining({ prompt: expect.stringContaining("verification") }));
    expect(execute).not.toHaveBeenCalled();
  });

  it("retries one empty text response before accepting the provider", async () => {
    const verifyText = vi.fn()
      .mockResolvedValueOnce({ text: "" })
      .mockResolvedValueOnce({ text: "ready" });

    const verification = await verifyAdapterMode(
      {
        vendor,
        model: { ...model, modelKey: "deepseek-v4-flash", labelZh: "DeepSeek V4 Flash", kind: "text" },
        apiKey: "sk-test",
        mode: mode({ taskKind: "chat" }),
      },
      { verifyText },
    );

    expect(verification.ok).toBe(true);
    expect(verifyText).toHaveBeenCalledTimes(2);
  });

  it("passes a synchronous media result only after the returned asset is readable", async () => {
    const execute = vi.fn().mockResolvedValue({ response: { url: "https://cdn.example.com/out.png" }, request: {} });
    const normalize = vi.fn().mockResolvedValue({
      result: result("succeeded", [{ type: "image", url: "https://cdn.example.com/out.png" }]),
      providerMeta: {},
    });
    const fetchAsset = vi.fn().mockResolvedValue({ contentType: "image/png", bytes: Buffer.from("png") });

    const verification = await verifyAdapterMode(
      { vendor, model, apiKey: "sk-test", mode: mode() },
      { execute, normalize, fetchAsset },
    );

    expect(verification.ok).toBe(true);
    expect(fetchAsset).toHaveBeenCalledWith("https://cdn.example.com/out.png", expect.objectContaining({ allowContentTypes: ["image/"] }));
  });

  it("polls an asynchronous mapping until it reaches a terminal success", async () => {
    const execute = vi
      .fn()
      .mockResolvedValueOnce({ response: { id: "job-1" }, request: {} })
      .mockResolvedValueOnce({ response: { status: "running" }, request: {} })
      .mockResolvedValueOnce({ response: { status: "done", url: "https://cdn.example.com/out.mp4" }, request: {} });
    const normalize = vi
      .fn()
      .mockResolvedValueOnce({ result: { ...result("queued"), kind: "text_to_video", id: "job-1" }, providerMeta: { task_id: "job-1" } })
      .mockResolvedValueOnce({ result: { ...result("running"), kind: "text_to_video", id: "job-1" }, providerMeta: {} })
      .mockResolvedValueOnce({
        result: {
          ...result("succeeded", [{ type: "video", url: "https://cdn.example.com/out.mp4" }]),
          kind: "text_to_video",
          id: "job-1",
        },
        providerMeta: { task_id: "job-1" },
      });
    const fetchAsset = vi.fn().mockResolvedValue({ contentType: "video/mp4", bytes: Buffer.from("mp4") });

    const verification = await verifyAdapterMode(
      {
        vendor,
        model: { ...model, kind: "video" },
        apiKey: "sk-test",
        mode: mode({
          taskKind: "text_to_video",
          query: { method: "GET", path: "/jobs/{{providerMeta.task_id}}" },
        }),
      },
      { execute, normalize, fetchAsset, sleep: async () => {}, maxPolls: 3 },
    );

    expect(verification.ok).toBe(true);
    expect(execute).toHaveBeenCalledTimes(3);
    expect(execute.mock.calls[1]?.[0].providerMeta).toEqual({ task_id: "job-1" });
    expect(execute.mock.calls[2]?.[0].providerMeta).toEqual({ task_id: "job-1" });
  });

  it("injects a local reference fixture into the declared request parameter", async () => {
    let capturedRequest: TaskRequest | undefined;
    let capturedMapping: Mapping | undefined;
    const execute: AdapterVerifierDependencies["execute"] = async (input) => {
      capturedRequest = input.request;
      capturedMapping = {
        id: "capture",
        vendorKey: input.vendor.key,
        modelKey: input.model.modelKey,
        taskKind: input.request.kind,
        name: "capture",
        enabled: false,
        create: input.operation,
        createdAt: now,
        updatedAt: now,
      };
      expect(input.localAssetReader?.("oxlyc-local://adapter-test/reference.png")?.contentType).toBe("image/png");
      const png = input.localAssetReader?.('oxlyc-local://adapter-test/reference.png')?.bytes as Buffer;
      expect(png.readUInt32BE(16)).toBe(256);
      for (let offset = 8; offset < png.length;) {
        const length = png.readUInt32BE(offset);
        let crc = 0xffffffff;
        for (const byte of png.subarray(offset + 4, offset + 8 + length)) {
          crc ^= byte;
          for (let bit = 0; bit < 8; bit++) crc = (crc >>> 1) ^ ((crc & 1) ? 0xedb88320 : 0);
        }
        expect((crc ^ 0xffffffff) >>> 0).toBe(png.readUInt32BE(offset + 8 + length));
        offset += length + 12;
      }
      return { response: { url: "https://cdn.example.com/out.png" }, request: {} };
    };

    const verification = await verifyAdapterMode(
      {
        vendor,
        model,
        apiKey: "sk-test",
        mode: mode({
          taskKind: "image_edit",
          referenceParam: "referenceImages",
          referenceShape: "array",
        }),
      },
      {
        execute,
        normalize: async () => ({
          result: result("succeeded", [{ type: "image", url: "https://cdn.example.com/out.png" }]),
          providerMeta: {},
        }),
        fetchAsset: async () => ({ contentType: "image/png", bytes: Buffer.from("png") }),
      },
    );

    expect(verification.ok).toBe(true);
    expect(capturedRequest?.extras?.referenceImages).toEqual(["oxlyc-local://adapter-test/reference.png"]);
    expect(capturedMapping?.taskKind).toBe("image_edit");
  });

  it("fails at verify_asset when the returned URL is not the expected media type", async () => {
    const onProgress = vi.fn();
    const verification = await verifyAdapterMode(
      { vendor, model, apiKey: "sk-test", mode: mode(), onProgress },
      {
        execute: async () => ({ response: {}, request: {} }),
        normalize: async () => ({
          result: result("succeeded", [{ type: "image", url: "https://cdn.example.com/not-an-image" }]),
          providerMeta: { task_id: 'provider-task-1' },
        }),
        fetchAsset: async () => {
          throw new Error("Unsupported content type: text/html");
        },
      },
    );

    expect(verification).toMatchObject({ ok: false, stage: "verify_asset" });
    expect(verification.error).toMatch(/content type/i);
    expect(verification).toMatchObject({ providerTaskId: 'provider-task-1', assetUrls: ['https://cdn.example.com/not-an-image'] });
    expect(onProgress).toHaveBeenCalledWith(expect.objectContaining({ providerTaskId: 'provider-task-1' }));
  });
});
