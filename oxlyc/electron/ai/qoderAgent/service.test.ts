import { writeNativeTextCompatibility } from '../../settings/nativeTextCompatibility';
// Account availability registers an authenticated endpoint, without assigning department models.
// Keep tokens stable and delegate main-profile routing to the shared selection policy.
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { discoverWindowsClientPaths } from '../clientDiscovery/windowsClients';
import { writePeFixture } from '../clientDiscovery/peFixtures';
vi.mock('../clientDiscovery/windowsClients', async original => ({
  ...await original<typeof import('../clientDiscovery/windowsClients')>(), discoverWindowsClientPaths: vi.fn(async () => []),
}));

vi.mock("electron", () => ({
  app: { getPath: () => os.tmpdir(), getAppPath: () => process.cwd() },
}));

const state = vi.hoisted(() => ({
  calls: [] as Array<Record<string, unknown>>,
  prepare: vi.fn(async (vendorKey: string, input: { apiKey: string; enabled: boolean }) => ({
    vendorKey, apiKey: "prepared-" + input.apiKey, enabled: input.enabled,
  })),
  profilesRoot: "",
  legacySyncs: 0,
  mainSyncs: 0,
  profileWrites: [] as Array<{ home: string; baseUrl: string; apiKey: string; model: string }>,
}));

vi.mock("../../catalog/catalogStore", () => ({
  readCatalog: () => ({ vendors: [], models: [], apiKeysByVendor: {} }),
  prepareCatalogApiKey: state.prepare,
  mutateCatalog: (
    fn: (tx: {
      upsertVendor: (v: Record<string, unknown>) => void;
      upsertApiKey: (v: Record<string, unknown>) => void;
      upsertModel: (m: Record<string, unknown>) => void;
    }) => void,
  ) => {
    fn({
      upsertVendor: (v) => state.calls.push({ kind: "vendor", ...v }),
      upsertApiKey: (v) => state.calls.push({ kind: "apiKey", ...v }),
      upsertModel: (m) => state.calls.push({ kind: "model", ...m }),
    });
  },
}));

vi.mock("../hermes/roleProfileSync", () => ({
  copyDirectorApiRuntimeToCrewProfiles: () => {
    state.legacySyncs += 1;
  },
  syncGeneralApiRuntimeToMainProfile: () => {
    state.mainSyncs += 1;
    return true;
  },
  roleProfileHome: (roleId: string) => path.join(state.profilesRoot, roleId),
  syncApiRuntimeToProfile: (runtime: { baseUrl: string; apiKey: string; model: string } | null, home: string) => {
    if (runtime) state.profileWrites.push({ home, ...runtime });
  },
}));

import {
  discoverConfiguredQoderEntry,
  ensureQoderAgentToken,
  readQoderAgentSettings,
  resolveConfiguredQoderEntry,
  saveQoderExecutablePath,
  setQoderAgentEnabled,
  startQoderAgentBackend,
  startQoderAgentBackendAtBoot,
  suspendQoderAgentBackend,
  writeQoderAgentSettings,
  normalizeQoderAgentSettings,
} from "./service";

const ENTRY = { hostExe: "/x/Qoder.exe", runtimeScript: "/x/runtime.mjs", installDir: "/x" };
const TOKEN = "abcdefghij0123456789_-KLMNOPQRSTuvwx";
// Existing departments must not be taken over by an account switch.
const CREW = ["director", "screenwriter", "storyboard-artist", "cinematographer", "gaffer", "production-designer"];

let settingsRoot = "";
const previousSettingsRoot = process.env.OXLYC_SETTINGS_DIR;

it('turning compatibility off closes HTTP and preserves per-account enablement and token for a later opt-in', async () => {
  const runAgent = vi.fn(async () => undefined);
  const options = { port: 0, token: TOKEN, resolveEntry: () => ENTRY, runAgent };
  const first = await setQoderAgentEnabled(true, options);
  if (!first.ok) throw new Error(first.error);
  const settings = readQoderAgentSettings(), writes = state.calls.length, syncs = state.mainSyncs;
  writeNativeTextCompatibility(false);
  // Even before lifecycle cleanup finishes, an old endpoint cannot accept work.
  expect((await fetch(first.status.baseUrl + '/models', { headers: { Authorization: `Bearer ${TOKEN}` } })).status).toBe(503);
  await suspendQoderAgentBackend();
  await expect(fetch(first.status.baseUrl + '/models')).rejects.toThrow();
  expect(await setQoderAgentEnabled(false, options)).toMatchObject({ ok: false });
  expect(readQoderAgentSettings()).toEqual(settings);
  expect(state.calls).toHaveLength(writes); expect(state.mainSyncs).toBe(syncs);
  expect(runAgent).not.toHaveBeenCalled();
  writeNativeTextCompatibility(true);
  expect(await startQoderAgentBackendAtBoot(options)).toBeUndefined();
  expect(readQoderAgentSettings()).toEqual(settings);
});

it('a delayed listener start cannot publish itself after compatibility is switched off', async () => {
  writeQoderAgentSettings({ enabled: true, token: TOKEN, model: 'saved-model' });
  const original = readQoderAgentSettings();
  const started = startQoderAgentBackend({ port: 0, token: TOKEN, resolveEntry: () => ENTRY });
  writeNativeTextCompatibility(false);
  expect(await started).toMatchObject({ ok: false });
  expect(state.calls).toEqual([]);
  expect(readQoderAgentSettings()).toEqual(original);
  writeNativeTextCompatibility(true); // existing afterEach performs its normal compatibility cleanup.
});

beforeEach(() => {
  settingsRoot = fs.mkdtempSync(path.join(os.tmpdir(), "oxlyc-qoder-agent-settings-"));
  state.profilesRoot = fs.mkdtempSync(path.join(os.tmpdir(), "oxlyc-qoder-agent-profiles-"));
  for (const roleId of CREW) fs.mkdirSync(path.join(state.profilesRoot, roleId), { recursive: true });
  process.env.OXLYC_SETTINGS_DIR = settingsRoot;
  writeNativeTextCompatibility(true);
  state.calls.length = 0;
  state.profileWrites.length = 0;
  state.legacySyncs = 0;
  state.mainSyncs = 0;
});

it('uses OS discovery before defaults and never substitutes a missing manual Qoder CLI', async () => {
  const saved = writeQoderAgentSettings({ enabled: true, model: 'existing', token: TOKEN, reasoningEffort: 'high' });
  const automatic = writePeFixture(path.join(settingsRoot, '已发现', 'bin/qodercli.exe'));
  const manual = writePeFixture(path.join(settingsRoot, '手选', 'qoder.exe'));
  const query = vi.mocked(discoverWindowsClientPaths).mockClear().mockResolvedValueOnce([path.join(settingsRoot, '已发现')]);
  expect((await discoverConfiguredQoderEntry(true))?.hostExe).toBe(automatic);
  expect(query).toHaveBeenCalledWith('qoder', true);
  expect(resolveConfiguredQoderEntry()?.hostExe).toBe(automatic);
  expect(await saveQoderExecutablePath(manual)).toEqual({ ok: true });
  expect((await saveQoderExecutablePath(writePeFixture(path.join(settingsRoot, 'Qoder.exe'), 2))).ok).toBe(false);
  expect((await discoverConfiguredQoderEntry(true))?.hostExe).toBe(manual);
  fs.unlinkSync(manual);
  expect(await discoverConfiguredQoderEntry(true)).toBeNull();
  expect(query).toHaveBeenCalledOnce();
  expect(readQoderAgentSettings()).toEqual({ ...saved, executablePath: manual });
  expect(await saveQoderExecutablePath('')).toEqual({ ok: true });
  expect(readQoderAgentSettings()).toEqual(saved);
  query.mockResolvedValueOnce([automatic]);
  expect((await discoverConfiguredQoderEntry())?.hostExe).toBe(automatic);
  expect(state.calls).toEqual([]);
});

it('persists installation and model independently of token creation and enable changes', () => {
  writeQoderAgentSettings({ enabled: false, executablePath: 'D:\\Qoder\\Qoder.exe', model: 'Qwen3.8-Flash' });
  const token = ensureQoderAgentToken();
  expect(readQoderAgentSettings()).toMatchObject({ enabled: false, executablePath: 'D:\\Qoder\\Qoder.exe', model: 'Qwen3.8-Flash', token });
  expect(normalizeQoderAgentSettings({ enabled: true }).model).toBe('Auto');
});

afterEach(async () => {
  await setQoderAgentEnabled(false, { port: 0, resolveEntry: () => null });
  fs.rmSync(settingsRoot, { recursive: true, force: true });
  fs.rmSync(state.profilesRoot, { recursive: true, force: true });
  if (previousSettingsRoot === undefined) delete process.env.OXLYC_SETTINGS_DIR;
  else process.env.OXLYC_SETTINGS_DIR = previousSettingsRoot;
});

function lastCall(kind: string): Record<string, unknown> | undefined {
  return [...state.calls].reverse().find((item) => item.kind === kind);
}

async function enable(): Promise<void> {
  const result = await setQoderAgentEnabled(true, {
    port: 0,
    token: TOKEN,
    resolveEntry: () => ENTRY,
    runAgent: async () => undefined,
  });
  expect(result.ok).toBe(true);
}

describe("Qoder 文本后端装配", () => {
  it("密钥准备失败时关闭监听，不发布未加密的接入信息，之后可重试", async () => {
    const onClose = vi.fn(async () => undefined);
    state.prepare.mockRejectedValueOnce(new Error("keyring locked"));
    const result = await startQoderAgentBackend({ port: 0, token: TOKEN, resolveEntry: () => ENTRY, onClose });
    expect(result).toEqual({ ok: false, error: "keyring locked" });
    expect(onClose).toHaveBeenCalledOnce();
    expect(lastCall("apiKey")).toBeUndefined();
    expect(lastCall("vendor")?.enabled).toBe(false);
    expect(state.mainSyncs).toBe(0);
    await enable();
    expect(lastCall("apiKey")?.apiKey).toBe("prepared-" + TOKEN);
  });

  it("等待系统加密时关闭兼容模式，不再写入目录或发布监听", async () => {
    const onClose = vi.fn(async () => undefined);
    state.prepare.mockImplementationOnce(async (vendorKey, input) => {
      writeNativeTextCompatibility(false);
      return { vendorKey, apiKey: "prepared-" + input.apiKey, enabled: input.enabled };
    });
    try {
      const result = await startQoderAgentBackend({ port: 0, token: TOKEN, resolveEntry: () => ENTRY, onClose });
      expect(result.ok).toBe(false);
      expect(onClose).toHaveBeenCalledOnce();
      expect(state.calls).toEqual([]);
      expect(state.mainSyncs).toBe(0);
    } finally {
      writeNativeTextCompatibility(true);
    }
  });

  it("开启后：catalog 写 bearer + 端点在用的那份 token（少了任一条就是 401）", async () => {
    await enable();
    expect(lastCall("vendor")).toMatchObject({ authType: "bearer", enabled: true, providerKind: "openai-compatible" });
    expect(lastCall("apiKey")).toMatchObject({ vendorKey: "qoder-agent", apiKey: "prepared-" + TOKEN, enabled: true });
    expect(String(lastCall("vendor")?.baseUrlHint)).toMatch(/^http:\/\/127\.0\.0\.1:\d+\/v1$/);
  });

  it("启用只注册通道并按既有选择同步主配置，不给部门指定 Qoder", async () => {
    await enable();
    expect(state.profileWrites).toEqual([]);
    expect(state.mainSyncs).toBe(1);
    expect(state.legacySyncs).toBe(0);
  });

  it("用户单独配过 custom/catalog 的角色不被接管", async () => {
    fs.writeFileSync(path.join(state.profilesRoot, "gaffer", ".oxlyc-runtime-source.json"), JSON.stringify({ mode: "custom" }));
    fs.writeFileSync(path.join(state.profilesRoot, "screenwriter", ".oxlyc-runtime-source.json"), JSON.stringify({ mode: "catalog" }));
    await enable();
    expect(state.profileWrites).toEqual([]);
    expect(state.legacySyncs).toBe(0);
  });

  it("停用只关闭通道并更新主配置，不回写部门或回退到其他模型", async () => {
    await enable();
    state.profileWrites.length = 0;
    await setQoderAgentEnabled(false, { port: 0, resolveEntry: () => null });
    expect(state.profileWrites).toEqual([]);
    expect(state.legacySyncs).toBe(0);
    expect(state.mainSyncs).toBe(2);
    expect(lastCall("vendor")).toMatchObject({ enabled: false });
  });

  it("token 一次生成后复用；只写 {enabled} 的合并语义不能把它清掉", async () => {
    const first = ensureQoderAgentToken();
    expect(first.length).toBeGreaterThan(30);
    expect(ensureQoderAgentToken()).toBe(first);
    // 反证：normalize 会把缺失的 token 归零，所以开关必须合并写当前值。
    writeQoderAgentSettings({ enabled: true });
    expect(readQoderAgentSettings().token).toBe("");
    await setQoderAgentEnabled(true, {
      port: 0,
      resolveEntry: () => ENTRY,
      runAgent: async () => undefined,
    });
    const stored = readQoderAgentSettings().token;
    expect(stored.length).toBeGreaterThan(30);
    await setQoderAgentEnabled(false, { port: 0, resolveEntry: () => null });
    expect(readQoderAgentSettings().token).toBe(stored);
    expect(ensureQoderAgentToken()).toBe(stored);
  });

  it("启动恢复开关只恢复账号通道，重复启动不写部门配置", async () => {
    expect(await startQoderAgentBackendAtBoot()).toBeUndefined();
    expect(state.mainSyncs).toBe(0);
    writeQoderAgentSettings({ enabled: true, token: TOKEN });
    const options = { port: 0, resolveEntry: () => ENTRY, runAgent: async () => undefined };
    expect(await startQoderAgentBackendAtBoot(options)).toBeUndefined();
    expect(await startQoderAgentBackendAtBoot(options)).toBeUndefined();
    expect(state.mainSyncs).toBe(1);
    expect(state.legacySyncs).toBe(0);
    expect(state.profileWrites).toEqual([]);
  });

  it('serializes a settings disable against concurrent background restoration', async () => {
    writeQoderAgentSettings({ enabled: true, token: TOKEN });
    const options = { port: 0, resolveEntry: () => ENTRY, runAgent: async () => undefined };
    const results = await Promise.all([
      startQoderAgentBackendAtBoot(options),
      startQoderAgentBackendAtBoot(options),
      setQoderAgentEnabled(false, { port: 0, resolveEntry: () => null }),
    ]);
    expect(results[0]).toBeUndefined();
    expect(results[1]).toBeUndefined();
    expect(results[2]).toMatchObject({ ok: true, status: { enabled: false, running: false } });
    expect(readQoderAgentSettings().enabled).toBe(false);
    expect(state.calls.filter(call => call.kind === 'vendor' && call.enabled === true)).toHaveLength(1);
  });
});
