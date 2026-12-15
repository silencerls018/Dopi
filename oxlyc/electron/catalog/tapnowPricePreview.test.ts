import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { TaskRequest } from "../runtime";
import { tapnowArguments } from "./tapnowArguments";
import { bindTapnowPrice, takeTapnowPrice, tapnowPricePreview } from "./tapnowPricePreview";
import { previewGenerationCost } from "./generationCost";
import type { TapnowModel } from "./tapnowSchema";

const stub = vi.hoisted(() => ({ identity: "session", call: vi.fn(), upload: vi.fn(), model: vi.fn() }));
vi.mock("./tapnowAuth", () => ({
  tapnowAccount: async () => ({ identity: stub.identity }),
  tapnowTools: async () =>
    ["create_image", "create_audio", "get_production_result", "estimate_generation_cost", "get_tapies_balance"].map(
      (name) => ({ name }),
    ),
  tapnowCall: stub.call,
}));
vi.mock("./tapnowUpload", () => ({ uploadTapnowReferences: stub.upload }));
vi.mock("./executableModel", () => ({ findExecutableModel: stub.model }));
vi.mock("./profileHttpRequest", () => ({
  templateContext: (request: TaskRequest) => ({ request: { params: request.extras?.archetypeInput } }),
}));

const image: TapnowModel = {
  kind: "image",
  name: "test",
  modes: [
    {
      id: "text",
      min: 0,
      max: 0,
      params: [{ key: "count", label: "count", type: "number", step: 1, min: 1, max: 4, options: [], defaultValue: 2 }],
    },
    { id: "reference", min: 1, max: 2, params: [] },
  ],
};
const audio: TapnowModel = { kind: "audio", name: "test", modes: [{ id: "speech", min: 0, max: 0, params: [] }] };
const task: TaskRequest = {
  kind: "text_to_image",
  prompt: "Private draft",
  extras: { projectId: "p", nodeId: "n", sceneCanvasId: "s", modelKey: "tapnow-image-test" },
};
const input = tapnowArguments(image, task.prompt, {});
const available = (model: TapnowModel) => ({
  vendor: { baseUrlHint: "local://tapnow" },
  model: { kind: model.kind, meta: { tapnowModel: model, tapnowScope: "session", tapnowAvailable: true } },
});
const quote = { estimated_tapies: 7, balance_covers: true, would_submit: true };
const reply = (structuredContent: unknown) => ({ content: [], structuredContent });
async function ticket(variants = 1) {
  const result = await tapnowPricePreview(task, variants, false);
  if (result.state !== "price" || !result.ticket) throw new Error("missing price");
  return result.ticket;
}
beforeEach(() => {
  vi.clearAllMocks();
  stub.identity = "session";
  stub.model.mockReturnValue(available(image));
  stub.call.mockImplementation(async (name) => reply(name === "get_tapies_balance" ? { spendable_tapies: 15 } : quote));
  stub.upload.mockResolvedValue({ image_ids: ["img"], project_id: "remote" });
});
afterEach(() => {
  vi.useRealTimers();
});

describe("TapNow preview and grant binding", () => {
  it("keeps prompts local on hover and multiplies only the number of serial runs", async () => {
    expect(await tapnowPricePreview(task, 2, false)).toMatchObject({
      amount: 14,
      variants: 2,
      unit: "Tapies",
      ticket: expect.any(String),
    });
    expect(stub.call.mock.calls[0]?.[1].arguments).toEqual({ prompt: "Preview", count: 2, model: "test" });
    expect(await tapnowPricePreview(task, 3, false)).toEqual({
      state: "price",
      amount: 21,
      unit: "Tapies",
      variants: 3,
      insufficient: true,
    });
  });
  it("requires explicit input permission for audio and references", async () => {
    const edit: TaskRequest = {
      ...task,
      kind: "image_edit",
      extras: { ...task.extras, archetypeInput: { tapnow_images: ["https://example.invalid/ref.png"] } },
    };
    expect(await tapnowPricePreview(edit, 1, false)).toEqual({ state: "inputs", images: 1 });
    stub.model.mockReturnValue(available(audio));
    expect(
      await tapnowPricePreview(
        { ...task, kind: "text_to_audio", extras: { ...task.extras, modelKey: "tapnow-audio-test" } },
        1,
        false,
      ),
    ).toEqual({ state: "inputs", images: 0 });
    expect(stub.call).not.toHaveBeenCalled();
    expect(stub.upload).not.toHaveBeenCalled();
    stub.model.mockReturnValue(available(image));
    const price = await tapnowPricePreview(edit, 1, true);
    expect(price.state).toBe("price");
    expect(JSON.stringify(price)).not.toContain("remote");
    expect(stub.upload).toHaveBeenCalledTimes(1);
    expect(stub.call.mock.calls[0]?.[1].arguments.image_ids).toEqual(["img"]);
  });
  it.each(["session", "project", "scene", "node", "prompt", "count"])("rejects a changed %s", async (field) => {
    const key = await ticket();
    bindTapnowPrice(key, "grant", ["n"]);
    const different = (key: string, original: string) => (key === field ? "changed" : original);
    expect(() =>
      takeTapnowPrice(
        "grant",
        different("session", "session"),
        different("project", "p"),
        different("scene", "s"),
        different("node", "n"),
        tapnowArguments(image, different("prompt", task.prompt), { count: field === "count" ? 3 : 2 }),
      ),
    ).toThrow(/重新估价/);
    expect(takeTapnowPrice("grant", "session", "p", "s", "n", input)).toBeUndefined();
  });
  it("expires unused prices, restricts grants to the original node and bounds serial use", async () => {
    vi.useFakeTimers();
    const key = await ticket();
    expect(() => bindTapnowPrice(key, "g", ["n", "other"])).toThrow();
    vi.advanceTimersByTime(120_001);
    expect(() => bindTapnowPrice(key, "g", ["n"])).toThrow();
    const pair = await ticket(2);
    bindTapnowPrice(pair, "first", ["n"]);
    expect(takeTapnowPrice("first", "session", "p", "s", "n", input)?.amount).toBe(7);
    vi.advanceTimersByTime(180_000);
    bindTapnowPrice(pair, "second", ["n"]);
    expect(() => bindTapnowPrice(pair, "third", ["n"])).toThrow();
    vi.advanceTimersByTime(1_800_001);
    expect(() => takeTapnowPrice("second", "session", "p", "s", "n", input)).toThrow();
  });
  it("does not issue a ticket when account or authorisation changes during estimation", async () => {
    stub.call.mockImplementationOnce(async () => {
      stub.identity = "another";
      return reply(quote);
    });
    await expect(ticket()).rejects.toThrow(/账号/);
    stub.identity = "session";
    stub.call.mockResolvedValueOnce(reply({ ...quote, would_submit: undefined }));
    await expect(ticket()).rejects.toThrow();
  });
  it("does not surface private errors or accept invalid counts", async () => {
    for (const variants of [0, -1, 1.2, 9]) {
      expect(await previewGenerationCost({ vendor: "tapnow", request: task, variants })).toEqual({
        state: "unavailable",
      });
    }
    expect(stub.call).not.toHaveBeenCalled();
    stub.call.mockRejectedValueOnce(new Error("TapNow https://example.invalid/?token=secret"));
    expect(await previewGenerationCost({ vendor: "tapnow", request: task, variants: 1 })).toEqual({
      state: "unavailable",
    });
  });
});
