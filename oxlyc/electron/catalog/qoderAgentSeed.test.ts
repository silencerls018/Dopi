import { describe, expect, it, vi } from "vitest";
vi.mock('electron', async () => ({ safeStorage: (await import('../testSupport/testSafeStorage')).testSafeStorage }))
vi.mock('../settings/nativeTextCompatibility', () => ({ isNativeTextBridgeEnabled: () => true }));
import type { CatalogState } from "./types";
import { applyBuiltinSeeds } from "./seedBuiltins";
import { resolveCatalogTextApi, textApiSelection } from "./generalApiRuntime";
import { QODER_AGENT_FIXED_PORT, QODER_AGENT_VENDOR_KEY } from "../ai/qoderAgent/chatServer";
import { QODER_AGENT_MODEL_KEY } from "../ai/qoderAgent/workerLaunch";
import { makeApiKeyRecordFromPlain } from "./secrets";
import { authHeaders, type AuthType } from "../ai/requestPipeline";

function emptyCatalog(): CatalogState {
  return { version: 7, vendors: [], models: [], mappings: [], apiKeysByVendor: {} };
}

const NOW = "2026-09-19T00:00:00.000Z";

describe("Qoder 本机文本后端 seed", () => {
  const { state } = applyBuiltinSeeds(emptyCatalog(), NOW);

  it("默认关闭、地址写死到固定端口、鉴权走 bearer", () => {
    const vendor = state.vendors.find((v) => v.key === QODER_AGENT_VENDOR_KEY);
    expect(vendor).toMatchObject({
      key: "qoder-agent",
      enabled: false,
      authType: "bearer",
      baseUrlHint: "http://127.0.0.1:49253/v1",
    });
  });

  it("固定端口避开 MCP 的回退区间（49152 起最多 +50；撞上去是双向坏）", () => {
    // 不 import mcpHttpServer（它会拉起 electron 依赖链），区间写死并留出处：
    // capabilityCore/mcpHttpServer.ts 的 MCP_FIXED_PORT=49152，占用时向后回退最多 50。
    const MCP_FIRST_PORT = 49152;
    const MCP_FALLBACK_SPAN = 50;
    const insideMcpWindow = QODER_AGENT_FIXED_PORT >= MCP_FIRST_PORT && QODER_AGENT_FIXED_PORT <= MCP_FIRST_PORT + MCP_FALLBACK_SPAN;
    expect(insideMcpWindow).toBe(false);
  });

  it("只播一个 text 模型（无头 Qoder 自带模型选择，不再造一层清单）", () => {
    const models = state.models.filter((m) => m.vendorKey === QODER_AGENT_VENDOR_KEY);
    expect(models.map((m) => m.modelKey)).toEqual([QODER_AGENT_MODEL_KEY]);
    expect(models[0].kind).toBe("text");
  });

  it("供应商关着时选择器标 disabled，不会让用户选中一个没人听的地址", () => {
    const row = textApiSelection(state).choices.find((item) => item.vendorKey === QODER_AGENT_VENDOR_KEY);
    expect(row?.reason).toBe("disabled");
    expect(resolveCatalogTextApi(state, { vendorKey: QODER_AGENT_VENDOR_KEY, modelKey: QODER_AGENT_MODEL_KEY })).toBeNull();
  });

  it("翻开供应商后：走 custom provider、Bearer 用本机 token、地址即固定回环端点", async () => {
    const opened: CatalogState = {
      ...state,
      vendors: state.vendors.map((v) => (v.key === QODER_AGENT_VENDOR_KEY ? { ...v, enabled: true } : v)),
      apiKeysByVendor: {
        ...state.apiKeysByVendor,
        [QODER_AGENT_VENDOR_KEY]: await makeApiKeyRecordFromPlain("local-loopback-token", QODER_AGENT_VENDOR_KEY, true, NOW, NOW),
      },
    };
    expect(resolveCatalogTextApi(opened, { vendorKey: QODER_AGENT_VENDOR_KEY, modelKey: QODER_AGENT_MODEL_KEY })).toMatchObject({
      provider: "custom",
      baseUrl: "http://127.0.0.1:49253/v1",
      model: QODER_AGENT_MODEL_KEY,
      apiKey: "local-loopback-token",
    });
  });

  it("本机 token 必须真发得出去：authType 若是 none，authHeaders() 会直接丢掉鉴权头（401 回归）", () => {
    expect(authHeaders("none", "local-loopback-token")).toEqual({});
    expect(authHeaders("bearer", "local-loopback-token")).toEqual({
      Authorization: "Bearer local-loopback-token",
    });
    const vendor = state.vendors.find((v) => v.key === QODER_AGENT_VENDOR_KEY);
    expect(authHeaders(vendor?.authType as AuthType, "local-loopback-token")).toEqual({
      Authorization: "Bearer local-loopback-token",
    });
  });

  it("token 记录缺失时解析失败：后端没起来就不该把角色指向端点", () => {
    const opened: CatalogState = {
      ...state,
      vendors: state.vendors.map((v) => (v.key === QODER_AGENT_VENDOR_KEY ? { ...v, enabled: true } : v)),
    };
    expect(resolveCatalogTextApi(opened, { vendorKey: QODER_AGENT_VENDOR_KEY, modelKey: QODER_AGENT_MODEL_KEY })).toBeNull();
    const row = textApiSelection(opened).choices.find((item) => item.vendorKey === QODER_AGENT_VENDOR_KEY);
    expect(row?.reason).toBe("missing-key");
  });

  it("重复种子幂等（不因新后端把已有 catalog 改动一遍）", () => {
    const once = applyBuiltinSeeds(emptyCatalog(), NOW).state;
    const twice = applyBuiltinSeeds(once, NOW);
    expect(twice.changed).toBe(false);
  });
});
