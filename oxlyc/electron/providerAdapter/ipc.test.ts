import { beforeEach, describe, expect, it, vi } from "vitest";

const handlers = new Map<string, (...args: unknown[]) => unknown>();

vi.mock("electron", () => ({
  ipcMain: {
    handle: (channel: string, handler: (...args: unknown[]) => unknown) => handlers.set(channel, handler),
  },
}));

import { registerProviderAdapterIpc } from "./ipc";
import { savedVendorConnection } from '../ai/onboarding/savedVendorConnection';

vi.mock('../ai/onboarding/savedVendorConnection', () => ({ savedVendorConnection: vi.fn() }));

describe("registerProviderAdapterIpc", () => {
  beforeEach(() => handlers.clear());

  it('uses the saved vendor identity and destination instead of renderer credential overrides', async () => {
    vi.mocked(savedVendorConnection).mockReturnValue({
      vendorKey: 'apimart', vendorName: 'APIMart', baseUrl: 'https://api.apimart.ai/v1',
      apiKey: 'saved-secret', authType: 'bearer', providerKind: 'openai-compatible',
      headers: {}, authHeader: undefined, authQueryParam: undefined,
    });
    const service = { start: vi.fn(() => ({ id: 'run' })), resumeInterrupted: vi.fn() };
    registerProviderAdapterIpc(service as never);
    const result = await handlers.get('oxlyc:provider-adapter:start')?.({}, {
      vendorKey: 'apimart', baseUrl: 'https://unrelated.example', apiKey: 'override',
      models: [{ modelKey: 'image-next', kind: 'image' }],
    });
    expect(service.start).toHaveBeenCalledWith(expect.objectContaining({
      vendorKey: 'apimart', baseUrl: 'https://api.apimart.ai/v1', apiKey: 'saved-secret',
      models: [{ modelKey: 'image-next', labelZh: undefined, kind: 'image' }],
    }));
    expect(JSON.stringify(result)).not.toContain('saved-secret');
  });

  it("exposes start/get/latest without returning credentials", async () => {
    const run = { id: "run-1", vendorKey: "example-com", stage: "queued" };
    const service = {
      start: vi.fn(() => run),
      getRun: vi.fn(() => run),
      latestRun: vi.fn(() => run),
      resumeInterrupted: vi.fn(),
    };
    registerProviderAdapterIpc(service as never);

    const started = await handlers.get("oxlyc:provider-adapter:start")?.({}, {
      vendorName: "Example",
      baseUrl: "https://api.example.com/v1",
      apiKey: "sk-secret",
      models: [{ modelKey: "paint-v2", kind: "image" }],
    });
    const fetched = await handlers.get("oxlyc:provider-adapter:get")?.({}, { runId: "run-1" });

    expect(started).toEqual({ ok: true, run });
    expect(JSON.stringify(started)).not.toContain("sk-secret");
    expect(fetched).toEqual({ ok: true, run });
    expect(service.resumeInterrupted).toHaveBeenCalledTimes(1);
  });
});
