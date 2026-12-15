/**
 * P2·importModelCatalogPackage 事务边界回归。
 *
 * 旧实现：逐 bundle 调公开 upsert（每个都 readCatalog→mutate→writeCatalog 立即落盘），
 * 一个 bundle 中途 throw 时，它前面已落盘的 vendor/key/model 不回滚 —— 磁盘上留下「半接入
 * vendor」（如 vendor + key 写了、但它的 model 校验失败没写，得到一个不可用的空壳供应商）。
 *
 * 根治：整包先在内存攒好、逐项校验，全部成功才一次性写盘；任一 bundle 失败则**整体不写**，
 * 返回清晰 errors + imported 计数全 0。事务边界设在单一写盘点，而不是逐函数补症状。
 */
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

let mockedUserDataRoot = "";
const tempRoots: string[] = [];

vi.mock("electron", async () => ({
  app: {
    getPath: () => mockedUserDataRoot,
    getAppPath: () => process.cwd(),
  },
  safeStorage: (await import('../testSupport/testSafeStorage')).testSafeStorage,
}));

function makeTempDir(prefix: string): string {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), prefix));
  tempRoots.push(dir);
  return dir;
}

const CURRENT = 3;

function writeRawCatalog(value: unknown): void {
  fs.writeFileSync(path.join(mockedUserDataRoot, "model-catalog.json"), JSON.stringify(value), "utf8");
}

function emptyCatalog(): void {
  writeRawCatalog({ version: CURRENT, vendors: [], models: [], mappings: [], apiKeysByVendor: {} });
}

function vendorBundle(over: Record<string, unknown> = {}): Record<string, unknown> {
  return {
    vendor: { key: "acme", name: "Acme", enabled: true, authType: "bearer", baseUrlHint: "https://acme.test" },
    apiKey: { apiKey: "sk-acme", enabled: true },
    models: [{ modelKey: "acme-large", vendorKey: "acme", kind: "text", enabled: true }],
    mappings: [],
    ...over,
  };
}

beforeEach(() => {
  mockedUserDataRoot = makeTempDir("oxlyc-catalog-import-");
  vi.resetModules();
});

afterEach(() => {
  for (const root of tempRoots.splice(0)) {
    fs.rmSync(root, { recursive: true, force: true });
  }
});

describe("catalog credential migration", () => {
  const legacy = { vendorKey: "acme", apiKey: "original-credential", enabled: true, createdAt: "c", updatedAt: "u" };
  const fixture = { version: 1, vendors: [], models: [], mappings: [], apiKeysByVendor: { acme: legacy } };
  const disk = () => fs.readFileSync(path.join(mockedUserDataRoot, "model-catalog.json"), "utf8");

  it("upgrades plaintext, preserves metadata, and reads after a cold start", async () => {
    writeRawCatalog(fixture);
    const store = await import("./catalogStore");
    await store.initializeCatalogKeys(true);
    expect(disk()).not.toContain(legacy.apiKey);
    vi.resetModules();
    const cold = await import("./catalogStore");
    const { decryptApiKeyRecord } = await import("./secrets");
    await cold.initializeCatalogKeys(true);
    const record = cold.readCatalog().apiKeysByVendor.acme;
    expect(record).toMatchObject({ enc: "safeStorage", enabled: true, createdAt: "c", updatedAt: "u" });
    expect(decryptApiKeyRecord(record)).toBe(legacy.apiKey);
  });

  it("never rewrites a future catalog or a record edited during OS encryption", async () => {
    const { initializeCatalogKeys } = await import("./catalogStore");
    const { safeStorage } = await import("electron");
    writeRawCatalog({ ...fixture, version: 999 });
    const original = disk();
    await initializeCatalogKeys(true);
    expect(disk()).toBe(original);
    writeRawCatalog(fixture);
    const replacement = { ...fixture, apiKeysByVendor: { acme: { ...legacy, apiKey: "replacement" } } };
    const encrypt = vi.spyOn(safeStorage, "encryptStringAsync").mockImplementationOnce(async value => {
      writeRawCatalog(replacement);
      return Buffer.from(value);
    });
    await initializeCatalogKeys(true);
    expect(JSON.parse(disk())).toEqual(replacement);
    encrypt.mockRestore();
  });

  it("protects existing credentials on failure, and never restores a key after disconnect", async () => {
    emptyCatalog();
    const { upsertModelCatalogVendorApiKey: save, clearModelCatalogVendorApiKey: clear } = await import("./catalogStore");
    const { safeStorage } = await import("electron");
    await save("acme", { apiKey: "first" });
    const original = disk();
    const encrypt = vi.spyOn(safeStorage, "encryptStringAsync").mockRejectedValueOnce(new Error("locked"));
    await expect(save("acme", { apiKey: "second" })).rejects.toThrow("locked");
    expect(disk()).toBe(original);
    const pending = save("acme", { apiKey: "third" });
    clear("acme");
    await expect(pending).rejects.toThrow("已取消");
    expect(JSON.parse(disk()).apiKeysByVendor.acme).toBeUndefined();
    encrypt.mockRestore();
  });

  it("allows only known public session flags without a keyring", async () => {
    const { prepareCatalogApiKey } = await import("./catalogStore");
    const { safeStorage } = await import("electron");
    const available = vi.spyOn(safeStorage, "isAsyncEncryptionAvailable").mockResolvedValue(false);
    await expect(prepareCatalogApiKey("sixhome", { apiKey: "sixhome-session" })).resolves.toMatchObject({ enc: "plain" });
    await expect(prepareCatalogApiKey("sixhome", { apiKey: "sixhome-session-private" })).rejects.toThrow("未保存");
    available.mockRestore();
  });
});

describe("importModelCatalogPackage — 事务边界（全成功才写，任一失败整体不写）", () => {
  it("全部合法 → 一次性落盘，imported 计数正确，errors 为空", async () => {
    emptyCatalog();
    const { importModelCatalogPackage, listModelCatalogVendors, listModelCatalogModels } = await import("./catalogStore");
    const res = await importModelCatalogPackage({
      vendors: [
        vendorBundle(),
        vendorBundle({
          vendor: { key: "globe", name: "Globe", enabled: true, authType: "bearer", baseUrlHint: "https://globe.test" },
          apiKey: { apiKey: "sk-globe", enabled: true },
          models: [{ modelKey: "globe-mini", vendorKey: "globe", kind: "image", enabled: true }],
        }),
      ],
    }) as { imported: { vendors: number; models: number; mappings: number }; errors: string[] };

    expect(res.errors).toEqual([]);
    expect(res.imported).toEqual({ vendors: 2, models: 2, mappings: 0 });
    expect(listModelCatalogVendors().map((v) => v.key).sort()).toEqual(["acme", "globe"]);
    expect(listModelCatalogModels().length).toBe(2);
  });

  it("第二个 bundle 的 model 非法（缺 modelKey）→ 整体不写，第一个合法 vendor 也不该留半成品", async () => {
    emptyCatalog();
    const { importModelCatalogPackage, listModelCatalogVendors, listModelCatalogModels } = await import("./catalogStore");
    const res = await importModelCatalogPackage({
      vendors: [
        vendorBundle(), // 合法
        vendorBundle({
          vendor: { key: "broken", name: "Broken", enabled: true, authType: "bearer", baseUrlHint: "https://broken.test" },
          apiKey: { apiKey: "sk-broken", enabled: true },
          // modelKey 缺失 → upsert 校验抛错
          models: [{ vendorKey: "broken", kind: "text", enabled: true }],
        }),
      ],
    }) as { imported: { vendors: number; models: number; mappings: number }; errors: string[] };

    // 失败：errors 非空、imported 全 0。
    expect(res.errors.length).toBeGreaterThan(0);
    expect(res.imported).toEqual({ vendors: 0, models: 0, mappings: 0 });
    // 关键：磁盘没留下任何半成品——第一个合法的 acme 也不在（整体回滚）。
    expect(listModelCatalogVendors()).toEqual([]);
    expect(listModelCatalogModels()).toEqual([]);
  });

  it("第一个 bundle 的 vendor 非法（缺 key）→ 后续合法 bundle 也整体不写", async () => {
    emptyCatalog();
    const { importModelCatalogPackage, listModelCatalogVendors } = await import("./catalogStore");
    const res = await importModelCatalogPackage({
      vendors: [
        vendorBundle({ vendor: { name: "NoKey", enabled: true } }), // 缺 key → 抛
        vendorBundle(), // 合法的 acme
      ],
    }) as { imported: { vendors: number; models: number; mappings: number }; errors: string[] };

    expect(res.errors.length).toBeGreaterThan(0);
    expect(res.imported).toEqual({ vendors: 0, models: 0, mappings: 0 });
    expect(listModelCatalogVendors()).toEqual([]);
  });

  it("整体不写时，已有 catalog 内容保持原样（不被空导入抹掉）", async () => {
    // 预置一个已有 vendor。
    writeRawCatalog({
      version: CURRENT,
      vendors: [{ key: "preexisting", name: "Pre", enabled: true, authType: "bearer", baseUrlHint: "https://pre.test", createdAt: "t", updatedAt: "t" }],
      models: [],
      mappings: [],
      apiKeysByVendor: {},
    });
    const { importModelCatalogPackage, listModelCatalogVendors } = await import("./catalogStore");
    await importModelCatalogPackage({
      vendors: [vendorBundle({ vendor: { name: "NoKey", enabled: true } })], // 非法 → 整体失败
    });
    // 已有 vendor 仍在，没被半截事务搞坏。
    expect(listModelCatalogVendors().map((v) => v.key)).toEqual(["preexisting"]);
  });

  it("空导入（vendors 为空）→ imported 全 0，errors 空，磁盘不被破坏", async () => {
    emptyCatalog();
    const { importModelCatalogPackage } = await import("./catalogStore");
    const res = await importModelCatalogPackage({ vendors: [] }) as {
      imported: { vendors: number; models: number; mappings: number };
      errors: string[];
    };
    expect(res).toEqual({ imported: { vendors: 0, models: 0, mappings: 0 }, errors: [] });
  });
});
