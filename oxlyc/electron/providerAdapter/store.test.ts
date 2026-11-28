import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import type { ProviderAdapterRun } from "./types";
import {
  ProviderAdapterStore,
  connectionFingerprint,
  recoverableAdapterRuns,
} from "./store";

const dirs: string[] = [];

afterEach(() => {
  for (const dir of dirs.splice(0)) fs.rmSync(dir, { recursive: true, force: true });
});

function createStore(): { store: ProviderAdapterStore; filePath: string } {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "oxlyc-provider-adapter-"));
  dirs.push(dir);
  const filePath = path.join(dir, "provider-adapters.json");
  return { store: new ProviderAdapterStore(filePath), filePath };
}

function run(overrides: Partial<ProviderAdapterRun> = {}): ProviderAdapterRun {
  return {
    id: "run-1",
    vendorKey: "example-com",
    vendorName: "Example",
    connectionFingerprint: "fingerprint",
    selectedModelKeys: ["paint-v2"],
    stage: "queued",
    repairAttempt: 0,
    models: [],
    sourceUrls: [],
    createdAt: "2026-08-07T00:00:00.000Z",
    updatedAt: "2026-08-07T00:00:00.000Z",
    ...overrides,
  };
}

describe("ProviderAdapterStore", () => {
  it("persists an updated run atomically and reloads it", () => {
    const { store, filePath } = createStore();
    store.upsertRun(run());
    store.updateRun("run-1", (current) => ({ ...current, stage: "testing" }));

    const reloaded = new ProviderAdapterStore(filePath);
    expect(reloaded.getRun("run-1")?.stage).toBe("testing");
    expect(fs.readdirSync(path.dirname(filePath)).filter((name) => name.endsWith(".tmp"))).toEqual([]);
  });

  it("never stores a raw API key in the JSON file", () => {
    const { store, filePath } = createStore();
    const rawKey = "sk-super-secret-adapter-key";
    store.upsertRun(
      run({
        connectionFingerprint: connectionFingerprint({
          baseUrl: "https://api.example.com/v1",
          authType: "bearer",
          apiKey: rawKey,
          selectedModelKeys: ["paint-v2"],
        }),
      }),
    );

    expect(fs.readFileSync(filePath, "utf8")).not.toContain(rawKey);
  });

  it("returns interrupted work for resume but excludes terminal runs", () => {
    const runs = [
      run({ id: "queued", stage: "queued" }),
      run({ id: "testing", stage: "testing" }),
      run({ id: "done", stage: "completed" }),
      run({ id: "partial", stage: "partial" }),
      run({ id: "failed", stage: "failed" }),
    ];

    expect(recoverableAdapterRuns(runs).map((item) => item.id)).toEqual(["queued", "testing"]);
  });

  it("marks recoverable work stale when the connection fingerprint changed", () => {
    const { store } = createStore();
    store.upsertRun(run({ stage: "compiling" }));

    store.markStaleIfConnectionChanged("run-1", "different-fingerprint");

    expect(store.getRun("run-1")?.stage).toBe("stale");
  });
});

describe("connectionFingerprint", () => {
  it("normalizes model order but changes when credentials change", () => {
    const left = connectionFingerprint({
      baseUrl: "https://api.example.com/v1/",
      authType: "bearer",
      apiKey: "key-a",
      selectedModelKeys: ["video", "image"],
    });
    const same = connectionFingerprint({
      baseUrl: "https://api.example.com/v1",
      authType: "bearer",
      apiKey: "key-a",
      selectedModelKeys: ["image", "video"],
    });
    const changed = connectionFingerprint({
      baseUrl: "https://api.example.com/v1",
      authType: "bearer",
      apiKey: "key-b",
      selectedModelKeys: ["image", "video"],
    });

    expect(left).toBe(same);
    expect(left).not.toBe(changed);
  });
});
