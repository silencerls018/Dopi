import fs from "node:fs";
import path from "node:path";
import { writeJsonFileAtomic } from "../jsonFile";

type LocalState = { os_crypt?: { encrypted_key?: string; [key: string]: unknown }; [key: string]: unknown };
function readState(directory: string): LocalState {
  try { return JSON.parse(fs.readFileSync(path.join(directory, "Local State"), "utf8")); }
  catch { return {}; }
}

/** Wait for Chromium's first OS-protected key to reach disk before starting a companion. */
export async function waitForMusicCryptoState(hostSessionData: string): Promise<void> {
  if (process.platform !== "win32") return;
  for (let attempt = 0; attempt < 200; attempt++) {
    if (readState(hostSessionData).os_crypt?.encrypted_key) return;
    await new Promise((resolve) => setTimeout(resolve, 100));
  }
  throw new Error("系统密钥存储正在初始化，请稍后重新打开音乐工作台。");
}

/**
 * Run before the companion initializes Chromium and only after its instance lock.
 * Windows safeStorage uses a per-profile key wrapped by DPAPI. Copy that opaque,
 * OS-protected key into OUR profile; never share writable Chromium sessions or
 * copy cookies/preferences, and never decrypt the key ourselves. macOS/Linux use
 * the unchanged host app name to select the same system keychain entry.
 */
export function syncMusicCryptoState(hostSessionData: string, musicData: string): void {
  if (process.platform !== "win32") return;
  const encryptedKey = readState(hostSessionData).os_crypt?.encrypted_key;
  if (!encryptedKey) throw new Error("请先打开主软件，再从工具栏启动音乐工作台，以读取已配置的 API。");
  const current = readState(musicData);
  if (current.os_crypt?.encrypted_key === encryptedKey) return;
  writeJsonFileAtomic(path.join(musicData, "Local State"), {
    ...current, os_crypt: { ...current.os_crypt, encrypted_key: encryptedKey },
  });
}
