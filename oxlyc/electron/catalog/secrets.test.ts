import { afterEach, describe, expect, it, vi } from "vitest";
import { safeStorage } from "electron";
import { cacheApiKeyRecords, decryptApiKeyRecord, decryptApiKeyRecordAsync,
  isSafeStorageAvailable, makeApiKeyRecordFromPlain, type ApiKeyRecord } from "./secrets";

vi.mock("electron", async () => ({ safeStorage: (await import("../testSupport/testSafeStorage")).testSafeStorage }));

const sample = (apiKey: string, enc?: ApiKeyRecord["enc"]): ApiKeyRecord =>
  ({ vendorKey: "fixture", apiKey, enc, enabled: true, createdAt: "c", updatedAt: "u" });
const encrypted = (value: string) => sample(Buffer.from(value).toString("base64"), "safeStorage");

afterEach(async () => {
  vi.restoreAllMocks();
  await cacheApiKeyRecords("catalog", []);
});

describe("OS credential storage", () => {
  it("round-trips without synchronous calls, including a fresh read of legacy ciphertext", async () => {
    expect(await isSafeStorageAvailable()).toBe(true);
    const rec = await makeApiKeyRecordFromPlain("sk-secret", "fixture", true, "c", "u");
    expect(rec).toEqual(encrypted("sk-secret"));
    expect(decryptApiKeyRecord(rec)).toBe("sk-secret");
    const fromDisk = { ...rec };
    const decrypt = vi.spyOn(safeStorage, "decryptStringAsync");
    await cacheApiKeyRecords("catalog", [fromDisk]);
    expect(decrypt).toHaveBeenCalledTimes(1);
    expect(decryptApiKeyRecord(fromDisk)).toBe("sk-secret");
    expect(decryptApiKeyRecord(encrypted("different"))).toBe("");
    await cacheApiKeyRecords("catalog", []);
    expect(decryptApiKeyRecord(fromDisk)).toBe("");
  });

  it("reads plain v1/v2 values and empty records", () => {
    expect(decryptApiKeyRecord(sample("raw", "plain"))).toBe("raw");
    expect(decryptApiKeyRecord(sample("legacy"))).toBe("legacy");
    expect(decryptApiKeyRecord(undefined)).toBe("");
    expect(decryptApiKeyRecord(sample(""))).toBe("");
  });

  it("does not downgrade new keys to plaintext when storage is temporarily locked", async () => {
    vi.spyOn(safeStorage, "isAsyncEncryptionAvailable").mockRejectedValueOnce(new Error("locked"));
    await expect(makeApiKeyRecordFromPlain("fixture", "vendor", true, "c", "u")).rejects.toThrow("未保存");
    expect(await isSafeStorageAvailable()).toBe(true);
  });

  it("keeps a failed decryption retryable and does not log sensitive details", async () => {
    const log = vi.spyOn(console, "error").mockImplementation(() => undefined);
    const value = encrypted("private");
    vi.spyOn(safeStorage, "decryptStringAsync").mockRejectedValueOnce(new Error("private"));
    expect(await decryptApiKeyRecordAsync(value)).toBe("");
    expect(log).toHaveBeenCalled();
    expect(JSON.stringify(log.mock.calls)).not.toContain("private");
    expect(await decryptApiKeyRecordAsync(value)).toBe("private");
  });

  it("never reinstates a key if a deletion finishes while decryption is pending", async () => {
    const value = encrypted("private");
    const loading = cacheApiKeyRecords("catalog", [value]);
    await cacheApiKeyRecords("catalog", []);
    await loading;
    expect(decryptApiKeyRecord(value)).toBe("");
  });
});
