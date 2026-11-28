import { performance } from "node:perf_hooks";
import { setTimeout as delay } from "node:timers/promises";
import { afterEach, describe, expect, it, vi } from "vitest";
import { createDepthInferencePacer, createDepthJobQueue } from "./depthVideoScheduling";

vi.mock("node:timers/promises", () => ({ setTimeout: vi.fn() }));
afterEach(() => vi.restoreAllMocks());

describe("depth background scheduling", () => {
  it("holds the next job until the active worker finishes, including failures", async () => {
    const enqueue = createDepthJobQueue();
    let failFirst!: (error: Error) => void;
    const active = new Promise<never>((_, reject) => { failFirst = reject; });
    const first = enqueue(() => active);
    const failure = expect(first).rejects.toThrow("worker failed");
    const nextWorker = vi.fn(async () => "asset-url");
    const next = enqueue(nextWorker);
    await Promise.resolve();
    expect(nextWorker).not.toHaveBeenCalled();
    failFirst(new Error("worker failed"));
    await failure;
    await expect(next).resolves.toBe("asset-url");
    expect(nextWorker).toHaveBeenCalledOnce();
  });

  it("leaves GPU idle time between windows, counting time already spent decoding", async () => {
    let now = 0;
    vi.spyOn(performance, "now").mockImplementation(() => now);
    const sleep = vi.mocked(delay).mockClear().mockImplementation(async (ms) => { now += Number(ms); });
    const pace = createDepthInferencePacer();
    const infer = vi.fn(async () => { now += 400; return "depth"; });
    await expect(pace(infer)).resolves.toBe("depth");
    expect(sleep).not.toHaveBeenCalled();
    now += 150;
    await pace(infer);
    expect(sleep).toHaveBeenLastCalledWith(250);
    now += 500;
    await pace(infer);
    expect(sleep).toHaveBeenCalledOnce();
  });
});
