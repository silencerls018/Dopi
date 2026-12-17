// Credentials remain in Electron's native format. Legacy plaintext is read only
// for compatibility and migrated when the OS keyring becomes available.
import { safeStorage } from "electron";

export type ApiKeyRecord = {
  vendorKey: string;
  /** Key material. Encoding indicated by `enc`. Legacy v1 records have no `enc` and are plaintext. */
  apiKey: string;
  /** v2+: how the apiKey above is encoded. Absent = legacy plaintext (v1). */
  enc?: "safeStorage" | "plain";
  enabled: boolean;
  createdAt: string;
  updatedAt: string;
};

export async function isSafeStorageAvailable(): Promise<boolean> {
  try {
    return await safeStorage.isAsyncEncryptionAvailable()
      && (process.platform !== "linux" || safeStorage.getSelectedStorageBackend() !== "basic_text");
  } catch {
    // An unavailable or locked keyring may recover later in the same session.
    return false;
  }
}

// Sync catalog readers (including event redaction) need the current keys. Keep
// only active ciphertexts, never key by vendor alone. A failed/aborted write
// must not displace the previous key or retain its replacement.
const prepared = new WeakMap<ApiKeyRecord, string>();
type Scope = "catalog" | "music" | "libtv" | "updream";
const active = new Map<Scope, Map<string, string>>();

export async function makeApiKeyRecordFromPlain(plain: string, vendorKey: string, enabled: boolean, createdAt: string, updatedAt: string): Promise<ApiKeyRecord> {
  if (!await isSafeStorageAvailable()) {
    throw new Error("系统安全存储暂不可用，请解锁系统钥匙串后重试。密钥未保存。");
  }
  const encrypted = await safeStorage.encryptStringAsync(plain);
  const record: ApiKeyRecord = { vendorKey, apiKey: encrypted.toString("base64"), enc: "safeStorage", enabled, createdAt, updatedAt };
  prepared.set(record, plain);
  return record;
}

export function decryptApiKeyRecord(rec: ApiKeyRecord | undefined): string {
  if (!rec?.apiKey) return "";
  if (rec.enc !== "safeStorage") return rec.apiKey;
  const fresh = prepared.get(rec);
  if (fresh !== undefined) return fresh;
  for (const keys of active.values()) {
    const value = keys.get(rec.apiKey);
    if (value !== undefined) return value;
  }
  return "";
}

export async function decryptApiKeyRecordAsync(rec: ApiKeyRecord | undefined): Promise<string> {
  const cached = decryptApiKeyRecord(rec);
  if (cached || !rec?.apiKey || rec.enc !== "safeStorage") return cached;
  try {
    const { result } = await safeStorage.decryptStringAsync(Buffer.from(rec.apiKey, "base64"));
    return result;
  } catch {
    console.error("[catalog] 无法解密已保存的凭据，已保留原记录。");
    return "";
  }
}

// Publish only after an atomic write, or from a fresh disk snapshot.
// A newer snapshot takes precedence over a still-pending OS decryption.
export async function cacheApiKeyRecords(scope: Scope, records: (ApiKeyRecord | undefined)[]): Promise<void> {
  const next = new Map<string, string>();
  const missing: ApiKeyRecord[] = [];
  for (const record of records) {
    if (!record?.apiKey || record.enc !== "safeStorage") continue;
    const value = decryptApiKeyRecord(record);
    if (value) next.set(record.apiKey, value);
    else missing.push(record);
  }
  active.set(scope, next);
  await Promise.all(missing.map(async record => {
    const value = await decryptApiKeyRecordAsync(record);
    if (value && active.get(scope) === next) next.set(record.apiKey, value);
  }));
}
