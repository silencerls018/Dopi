import http from "node:http";
import type { AddressInfo } from "node:net";
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import { FetchIdleTimeout, hardenedFetch } from "./hardenedFetch";

let server: http.Server;
let baseUrl = "";

beforeAll(async () => {
  server = http.createServer((_req, res) => {
    res.writeHead(200, { "Content-Type": "image/png" });
    res.end(Buffer.from([1, 2, 3]));
  });
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  baseUrl = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
});

afterAll(() => server?.close());
afterEach(() => vi.restoreAllMocks());

describe("hardenedFetch 私网边界", () => {
  it("默认继续拒绝 loopback", async () => {
    await expect(hardenedFetch(`${baseUrl}/view`)).rejects.toThrow("private/loopback");
  });

  it("只允许显式配置的精确 origin", async () => {
    await expect(hardenedFetch(`${baseUrl}/view`, { allowedPrivateOrigins: [baseUrl] })).resolves.toMatchObject({
      status: 200,
      contentType: "image/png",
    });
    await expect(
      hardenedFetch(`${baseUrl}/view`, { allowedPrivateOrigins: ["http://127.0.0.1:1"] }),
    ).rejects.toThrow("private/loopback");
  });

  it("默认 fetch 被 TLS/ECONNRESET 复位时，用受限 IPv4 通道完成 GET", async () => {
    const reset = Object.assign(new Error("read ECONNRESET"), { code: "ECONNRESET" });
    vi.spyOn(globalThis, "fetch").mockRejectedValue(new TypeError("fetch failed", { cause: reset }));
    const result = await hardenedFetch(`${baseUrl}/view`, { allowedPrivateOrigins: [baseUrl] });
    expect(result.status).toBe(200);
    expect(result.bytes).toEqual(Buffer.from([1, 2, 3]));
  });

  it.each(['complete', 'stall', 'deadline'] as const)('bounds a slow download by progress and total time: %s', async mode => {
    vi.useFakeTimers();
    try {
      let stream!: ReadableStreamDefaultController<Uint8Array>;
      vi.spyOn(globalThis, 'fetch').mockImplementation(async (_url, init) => new Response(new ReadableStream<Uint8Array>({
        start(controller) {
          stream = controller;
          init!.signal!.addEventListener('abort', () => controller.error(init!.signal!.reason), { once: true });
        },
      })));
      const request = hardenedFetch(baseUrl, { allowedPrivateOrigins: [baseUrl], timeoutMs: 100, idleTimeoutMs: 40 });
      const checked = mode === 'complete' ? expect(request).resolves.toMatchObject({ bytes: Buffer.from([1, 2, 3]) })
        : mode === 'stall' ? expect(request).rejects.toBeInstanceOf(FetchIdleTimeout) : expect(request).rejects.toThrow('timed out after 100ms');
      for (const byte of [1, 2, 3]) {
        await vi.advanceTimersByTimeAsync(30);
        stream.enqueue(Uint8Array.of(byte));
        if (mode === 'stall') break;
      }
      if (mode === 'complete') stream.close();
      else await vi.advanceTimersByTimeAsync(50);
      await checked;
    } finally { vi.useRealTimers(); }
  });
});
