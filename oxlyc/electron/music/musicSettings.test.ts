import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
vi.mock("../settings/settingsRoot", () => ({ getSettingsRoot: () => process.env.MUSIC_SETTINGS_TEST_ROOT }));
const storage = vi.hoisted(() => ({
  isAsyncEncryptionAvailable: vi.fn(async () => true),
  getSelectedStorageBackend: () => "gnome_libsecret",
  encryptStringAsync: vi.fn(async (value: string) => Buffer.from([...value].reverse().join(""))),
  decryptStringAsync: vi.fn(async (value: Buffer) => ({ result: [...value.toString()].reverse().join(""), shouldReEncrypt: false })),
}));
vi.mock("electron", () => ({ safeStorage: storage }));
import { initializeMusicKeys, musicCredentials, musicSettingsView, readMusicSettings, saveMusicSettings } from "./musicSettings";
import { resolveGeneralApiRuntimeWithCatalog } from "../catalog/generalApiRuntime";
import type { CatalogState } from "../catalog/types";

describe("music API separation and general API inheritance", () => {
  let root: string;
  const write = (name: string, data: unknown) => fs.writeFileSync(path.join(root, name), JSON.stringify(data));
  const read = (name: string) => JSON.parse(fs.readFileSync(path.join(root, name), "utf8"));
  const makeCatalog = () => ({
    models: [{ modelKey: "deepseek", modelAlias: "deepseek-chat", vendorKey: "v", kind: "text", enabled: true }],
    vendors: [{ key: "v", name: "DeepSeek", enabled: true, baseUrlHint: "https://api.deepseek.com/v1", providerKind: "openai-compatible", authType: "bearer" }],
    apiKeysByVendor: { v: { apiKey: "general-key", enabled: true, enc: "plain" } },
  });
  beforeEach(() => {
    root = fs.mkdtempSync(path.join(os.tmpdir(), "music-settings-test-"));
    vi.stubEnv("MUSIC_SETTINGS_TEST_ROOT", root);
    for (const name of ["KEY", "BASE_URL", "MODEL", "PROVIDER"]) vi.stubEnv(`OXLYC_ONBOARDING_AGENT_${name}`, "");
  });
  afterEach(() => {
    vi.unstubAllEnvs();
    fs.rmSync(root, { recursive: true, force: true });
  });
  it.each([null, {}, { models: [null], vendors: [] }, { models: makeCatalog().models }])(
    "keeps startup and legacy music settings intact with an incomplete catalog %j", async catalog => {
      const legacy = { analysisModelKey: "deepseek" };
      write("music-settings.json", legacy);
      write("model-catalog.json", catalog);
      await initializeMusicKeys();
      expect(readMusicSettings().analysisApiMode).toBe("custom");
      expect(() => musicCredentials("analysis")).toThrow("完整填写自定义");
      expect(read("music-settings.json")).toEqual(legacy);
      expect(read("model-catalog.json")).toEqual(catalog);
      write("model-catalog.json", makeCatalog());
      expect(musicCredentials("analysis")).toMatchObject({ model: "deepseek-chat", apiKey: "general-key" });
    },
  );
  it("inherits the same general API as other roles without any music settings and follows edits", () => {
    const state = makeCatalog();
    write("model-catalog.json", state);
    expect(readMusicSettings().analysisApiMode).toBe("general");
    const roleApi = resolveGeneralApiRuntimeWithCatalog(() => state as unknown as CatalogState)!;
    expect(musicCredentials("analysis")).toMatchObject({
      apiKey: roleApi.apiKey, model: roleApi.model, endpoint: `${roleApi.baseUrl}/chat/completions`,
    });
    expect(musicSettingsView().generalApi?.model).toBe("deepseek-chat");
    state.apiKeysByVendor.v.apiKey = "updated-general-key";
    state.vendors[0].baseUrlHint = "https://relay.example/v1";
    state.models[0].modelAlias = "updated-model";
    write("model-catalog.json", state);
    expect(musicCredentials("analysis")).toMatchObject({ apiKey: "updated-general-key", model: "updated-model", endpoint: "https://relay.example/v1/chat/completions" });
    expect(fs.existsSync(path.join(root, "music-settings.json"))).toBe(false);
    expect(read("model-catalog.json")).toEqual(state);
  });
  it("uses the same launcher fallback and supports local no-key text services", () => {
    vi.stubEnv("OXLYC_ONBOARDING_AGENT_KEY", "launcher-key");
    vi.stubEnv("OXLYC_ONBOARDING_AGENT_BASE_URL", "http://localhost:9000/v1");
    vi.stubEnv("OXLYC_ONBOARDING_AGENT_MODEL", "launcher-model");
    expect(musicCredentials("analysis")).toMatchObject({ apiKey: "launcher-key", model: "launcher-model" });
    const state = makeCatalog();
    state.vendors[0].authType = "none";
    state.apiKeysByVendor.v.apiKey = "";
    write("model-catalog.json", state);
    expect(musicCredentials("analysis")).toMatchObject({ apiKey: "no-key-required", model: "deepseek-chat" });
  });
  it.each([['anthropic', 'messages'], ['openai-responses', 'responses'], ['openai-compatible', 'chat/completions']])("respects the inherited %s protocol", (protocol, route) => {
    const state = makeCatalog();
    state.vendors[0].providerKind = protocol;
    write("model-catalog.json", state);
    expect(musicCredentials("analysis")).toMatchObject({ protocol, endpoint: `https://api.deepseek.com/v1/${route}` });
  });
  it("does not use disabled general keys", () => {
    const state = makeCatalog();
    state.apiKeysByVendor.v.enabled = false;
    write("model-catalog.json", state);
    expect(() => musicCredentials("analysis")).toThrow("通用 API 尚未配置");
  });
  it("only overrides analysis after custom mode is selected, and switches back to general", async () => {
    write("model-catalog.json", makeCatalog());
    const custom = { ...readMusicSettings(), analysisBaseUrl: "https://analysis.example/v1", analysisModel: "custom-model", analysisApiKey: "custom-key" };
    await saveMusicSettings(custom);
    expect(musicCredentials("analysis").apiKey).toBe("general-key");
    await saveMusicSettings({ ...readMusicSettings(), analysisApiMode: "custom" });
    expect(musicCredentials("analysis")).toMatchObject({ apiKey: "custom-key", model: "custom-model", endpoint: "https://analysis.example/v1/chat/completions" });
    await saveMusicSettings({ ...readMusicSettings(), analysisApiMode: "general" });
    expect(musicCredentials("analysis").apiKey).toBe("general-key");
    expect(read("model-catalog.json")).toEqual(makeCatalog());
  });
  it("reports incomplete custom settings without silently falling back to the general key", async () => {
    write("model-catalog.json", makeCatalog());
    await saveMusicSettings({ ...readMusicSettings(), analysisApiMode: "custom" });
    expect(() => musicCredentials("analysis")).toThrow("完整填写自定义");
  });
  it("requires separate external keys even if the catalog or launcher contains general keys", () => {
    write("model-catalog.json", makeCatalog());
    vi.stubEnv("OXLYC_ONBOARDING_AGENT_KEY", "launcher-key");
    expect(() => musicCredentials("music")).toThrow("ElevenLabs 官网");
    expect(() => musicCredentials("freesound")).toThrow("Freesound 凭证申请页");
    write("music-settings.json", { musicVendorKey: "v", freesoundVendorKey: "v" });
    expect(musicSettingsView().legacyExternalCredentials).toBe(true);
    expect(() => musicCredentials("music")).toThrow("ElevenLabs");
    expect(() => musicCredentials("freesound")).toThrow("Freesound");
  });
  it("uses each external key only with its official endpoint, independently of the catalog", async () => {
    await saveMusicSettings({ ...readMusicSettings(), elevenLabsApiKey: "eleven-key", freesoundApiKey: "freesound-key" });
    expect(musicCredentials("music")).toEqual({ apiKey: "eleven-key", endpoint: "https://api.elevenlabs.io/v1/music?output_format=mp3_44100_128", model: "music_v2" });
    expect(musicCredentials("freesound")).toEqual({ apiKey: "freesound-key", endpoint: "https://freesound.org/apiv2/search/text/", model: "" });
    write("model-catalog.json", makeCatalog());
    expect(musicCredentials("music").apiKey).toBe("eleven-key");
    expect(musicCredentials("freesound").apiKey).toBe("freesound-key");
  });
  it("encrypts independent keys and never returns key material or records to the renderer", async () => {
    const view = await saveMusicSettings({ ...readMusicSettings(), analysisApiKey: "analysis-secret", elevenLabsApiKey: "eleven-secret", freesoundApiKey: "freesound-secret" });
    const stored = fs.readFileSync(path.join(root, "music-settings.json"), "utf8");
    for (const secret of ["analysis-secret", "eleven-secret", "freesound-secret"]) {
      expect(stored).not.toContain(secret);
      expect(JSON.stringify(view)).not.toContain(secret);
    }
    expect(JSON.stringify(view)).not.toContain("KeyRecord");
    expect(read("music-settings.json").elevenLabsKeyRecord.enc).toBe("safeStorage");
    expect(view).toMatchObject({ hasAnalysisApiKey: true, hasElevenLabsApiKey: true, hasFreesoundApiKey: true });
  });
  it("loads all three encrypted keys again after a cold start and follows external rotations", async () => {
    await saveMusicSettings({ ...readMusicSettings(), analysisApiMode: "custom", analysisBaseUrl: "https://example.org",
      analysisModel: "fixture-model", analysisApiKey: "analysis", elevenLabsApiKey: "first", freesoundApiKey: "sound" });
    const saved = read("music-settings.json");
    write("music-settings.json", {});
    await initializeMusicKeys();
    expect(() => musicCredentials("music")).toThrow("ElevenLabs");
    write("music-settings.json", saved);
    storage.decryptStringAsync.mockClear();
    await initializeMusicKeys();
    expect(storage.decryptStringAsync).toHaveBeenCalledTimes(3);
    expect(musicCredentials("analysis").apiKey).toBe("analysis");
    expect(musicCredentials("music").apiKey).toBe("first");
    expect(musicCredentials("freesound").apiKey).toBe("sound");
    saved.elevenLabsKeyRecord.apiKey = (await storage.encryptStringAsync("second")).toString("base64");
    write("music-settings.json", saved);
    await initializeMusicKeys();
    expect(musicCredentials("music").apiKey).toBe("second");
    expect(read("music-settings.json")).toEqual(saved);
  });
  it("serializes overlapping saves and leaves all previous records intact after an encryption failure", async () => {
    const current = readMusicSettings();
    await Promise.all([
      saveMusicSettings({ ...current, elevenLabsApiKey: "first" }),
      saveMusicSettings({ ...current, freesoundApiKey: "second" }),
    ]);
    const before = read("music-settings.json");
    expect(musicCredentials("music").apiKey).toBe("first");
    expect(musicCredentials("freesound").apiKey).toBe("second");
    storage.isAsyncEncryptionAvailable.mockResolvedValueOnce(false);
    await expect(saveMusicSettings({ ...current, elevenLabsApiKey: "new", freesoundApiKey: "" })).rejects.toThrow("系统安全存储");
    expect(read("music-settings.json")).toEqual(before);
    expect(musicCredentials("music").apiKey).toBe("first");
    await saveMusicSettings({ ...current, elevenLabsApiKey: "retry" });
    expect(musicCredentials("music").apiKey).toBe("retry");
  });
  it("retains omitted keys, rotates without restart, and removes only an explicitly cleared key", async () => {
    await saveMusicSettings({ ...readMusicSettings(), elevenLabsApiKey: "eleven-first", freesoundApiKey: "freesound-key" });
    await saveMusicSettings({ ...readMusicSettings(), musicModel: "music_v1" });
    expect(musicCredentials("music")).toMatchObject({ apiKey: "eleven-first", model: "music_v1" });
    await saveMusicSettings({ ...readMusicSettings(), elevenLabsApiKey: "eleven-second" });
    expect(musicCredentials("music").apiKey).toBe("eleven-second");
    await saveMusicSettings({ ...readMusicSettings(), elevenLabsApiKey: "" });
    expect(() => musicCredentials("music")).toThrow("ElevenLabs");
    expect(musicCredentials("freesound").apiKey).toBe("freesound-key");
  });
  it("preserves a legacy explicit analysis selection as custom without copying external vendor references", async () => {
    write("model-catalog.json", makeCatalog());
    write("music-settings.json", { analysisModelKey: "deepseek", musicVendorKey: "v", freesoundVendorKey: "v", musicModel: "music_v1" });
    expect(readMusicSettings()).toMatchObject({ analysisApiMode: "custom", analysisModel: "deepseek-chat" });
    await saveMusicSettings(readMusicSettings());
    expect(musicCredentials("analysis").apiKey).toBe("general-key");
    const stored = read("music-settings.json");
    expect(stored.version).toBe(2);
    expect(stored.musicVendorKey).toBeUndefined();
    expect(stored.freesoundVendorKey).toBeUndefined();
    expect(() => musicCredentials("music")).toThrow("ElevenLabs");
  });
  it("rejects invalid music versions, credentials and analysis URLs without overwriting settings", async () => {
    await saveMusicSettings({ ...readMusicSettings(), elevenLabsApiKey: "saved-key" });
    await expect(saveMusicSettings({ ...readMusicSettings(), musicModel: "deepseek-chat" as never })).rejects.toThrow("音乐生成版本");
    await expect(saveMusicSettings({ ...readMusicSettings(), elevenLabsApiKey: "x".repeat(4097) })).rejects.toThrow("格式");
    await expect(saveMusicSettings({ ...readMusicSettings(), analysisBaseUrl: "https://user:secret@api.example" })).rejects.toThrow("API 地址");
    expect(musicCredentials("music").apiKey).toBe("saved-key");
  });
  it('selects a saved API or client without changing the general default, and fails closed when removed', async () => {
    write('hermes-account-compatibility.json', { enabled: true });
    const state = makeCatalog();
    state.models.push({ modelKey: 'codex-agent', modelAlias: 'codex-agent', vendorKey: 'codex-agent', kind: 'text', enabled: true });
    state.vendors.push({ key: 'codex-agent', name: 'Codex', enabled: true, baseUrlHint: 'http://127.0.0.1:49255/v1', providerKind: 'openai-compatible', authType: 'bearer' });
    Object.assign(state.apiKeysByVendor, { 'codex-agent': { apiKey: 'local-token', enabled: true, enc: 'plain' } });
    Object.assign(state, { defaultTextModel: { vendorKey: 'v', modelKey: 'deepseek' } });
    write('model-catalog.json', state);
    await saveMusicSettings({ ...readMusicSettings(), analysisApiMode: 'catalog',
      analysisSource: { vendorKey: 'codex-agent', modelKey: 'codex-agent', nativeModel: 'client-music-model' }, elevenLabsApiKey: 'music-secret' });
    expect(musicCredentials('analysis')).toMatchObject({ apiKey: 'local-token', model: 'codex-agent', nativeVendor: 'codex-agent', nativeModel: 'client-music-model' });
    expect(read('model-catalog.json')).toEqual(state);
    expect(JSON.stringify(musicSettingsView())).not.toContain('local-token');
    expect(musicCredentials('music')).toMatchObject({ apiKey: 'music-secret', model: 'music_v2' });
    state.vendors[1].enabled = false; write('model-catalog.json', state);
    expect(() => musicCredentials('analysis')).toThrow('不会自动切换账号');
    expect(readMusicSettings().analysisSource?.nativeModel).toBe('client-music-model');
    await saveMusicSettings({ ...readMusicSettings(), analysisApiMode: 'general' });
    expect(musicCredentials('analysis')).toMatchObject({ model: 'deepseek-chat', apiKey: 'general-key' });
  });
});
