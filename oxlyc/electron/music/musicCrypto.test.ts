import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { syncMusicCryptoState, waitForMusicCryptoState } from "./musicCrypto";

describe.skipIf(process.platform !== "win32")("music Windows encrypted-key bootstrap", () => {
  let root: string;
  let host: string;
  let music: string;
  const write = (dir: string, value: unknown) => {
    fs.mkdirSync(dir, { recursive: true });
    fs.writeFileSync(path.join(dir, "Local State"), JSON.stringify(value));
  };
  beforeEach(() => {
    root = fs.mkdtempSync(path.join(os.tmpdir(), "music-crypto-test-"));
    host = path.join(root, "host");
    music = path.join(root, "music");
  });
  afterEach(() => { vi.useRealTimers(); fs.rmSync(root, { recursive: true, force: true }); });
  it("copies only the OS-protected encryption key and preserves both profiles' other state", () => {
    const hostState = { os_crypt: { encrypted_key: "opaque-dpapi-wrapped-key" }, privateHostPreferences: "never-copy" };
    write(host, hostState);
    write(music, { companionPreferences: "preserve", os_crypt: { audit_enabled: true } });
    syncMusicCryptoState(host, music);
    expect(JSON.parse(fs.readFileSync(path.join(music, "Local State"), "utf8"))).toEqual({
      companionPreferences: "preserve", os_crypt: { audit_enabled: true, encrypted_key: "opaque-dpapi-wrapped-key" },
    });
    expect(JSON.parse(fs.readFileSync(path.join(host, "Local State"), "utf8"))).toEqual(hostState);
  });
  it("waits for the host's initial key to persist before allowing launch", async () => {
    vi.useFakeTimers();
    const ready = waitForMusicCryptoState(host);
    write(host, { os_crypt: { encrypted_key: "persisted-key" } });
    await vi.advanceTimersByTimeAsync(100);
    await ready;
  });
  it("fails clearly without a host key instead of inventing a different encryption identity", () => {
    expect(() => syncMusicCryptoState(host, music)).toThrow("请先打开主软件");
    expect(fs.existsSync(music)).toBe(false);
  });
  it("bounds the first-run wait", async () => {
    vi.useFakeTimers();
    const assertion = expect(waitForMusicCryptoState(host)).rejects.toThrow("系统密钥存储正在初始化");
    await vi.advanceTimersByTimeAsync(20_000);
    await assertion;
  });
});
