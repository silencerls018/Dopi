import { describe, expect, it } from "vitest";
import { LIBTV_CURATED_MODELS } from "./libtv";
import { applyBuiltinSeeds } from "./seedBuiltins";

describe("LibTV curated model catalog", () => {
  it("upgrades all four historical LibTV seed mappings with read-only lookup while retaining disabled mappings", () => {
    const now = "2026-11-23";
    const initial = applyBuiltinSeeds({ version: 3, vendors: [], models: [], mappings: [], apiKeysByVendor: {} }, now).state;
    const mappings = initial.mappings.map(m => m.vendorKey === 'libtv-live' ? { ...m, query: undefined, enabled: false } : m);
    const upgraded = applyBuiltinSeeds({ ...initial, mappings }, now);
    const libtv = upgraded.state.mappings.filter(m => m.vendorKey === 'libtv-live');
    expect(libtv).toHaveLength(4);
    for (const mapping of libtv) {
      expect(mapping.enabled).toBe(false);
      expect(mapping.query?.process?.args).toEqual(['query']);
      expect(mapping.query?.response_mapping).toMatchObject({ error_message: 'fail_reason' });
    }
    expect(applyBuiltinSeeds(upgraded.state, now).changed).toBe(false);
  });
  it("contains every image model returned by the live LibTV account", () => {
    const images = LIBTV_CURATED_MODELS.filter((model) => model.kind === "image");
    expect(images).toHaveLength(19);
    expect(images.map((model) => model.modelKey)).toEqual(expect.arrayContaining([
      "lib-image-2.5-s", "lib-image-2.5-f", "lib-image-2", "nebula-ultra", "nebula-2-flash", "doubao-seedream-5-0-pro", "qwen-image-3",
      "mj-v8.2", "mj-v8.1", "mj-v7", "mj-niji7", "jimeng-4.6", "seedream-5", "seedream-4.5",
      "z-image", "nebula-core", "qwen", "qwen-edit", "seedream-4",
    ]));
    expect(images.every((model) => model.archetypeId && model.meta.modelName)).toBe(true);
  });

  it("contains all 33 video models returned by the live LibTV account", () => {
    const videos = LIBTV_CURATED_MODELS.filter((model) => model.kind === "video");
    expect(videos).toHaveLength(33);
    expect(new Set(videos.map((model) => model.modelKey)).size).toBe(33);
    expect(videos.every((model) => model.archetypeId && model.meta.modelName)).toBe(true);
  });
});

