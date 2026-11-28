import { beforeEach, describe, expect, it, vi } from "vitest";
import { HermesClientError } from "./types";

const handlers = new Map<string, (...args: unknown[]) => unknown>();

vi.mock("electron", () => ({
  ipcMain: {
    handle: (channel: string, handler: (...args: unknown[]) => unknown) => handlers.set(channel, handler),
  },
}));

vi.mock("./runtimeUpdate", () => ({ checkHermesRuntimeUpdate: vi.fn(), installHermesRuntimeUpdate: vi.fn(), explainHermesUpdateError: String }));
import { checkHermesRuntimeUpdate, installHermesRuntimeUpdate } from "./runtimeUpdate";
import { registerHermesRuntimeIpc } from "./runtimeIpc";

describe("registerHermesRuntimeIpc", () => {
  beforeEach(() => handlers.clear());

  it("returns only sanitized readiness information", async () => {
    registerHermesRuntimeIpc({
      probe: vi.fn(async () => ({
        health: { status: "ok", platform: "hermes-agent", version: "1.2.3" },
        capabilities: {
          object: "hermes.api_server.capabilities",
          platform: "hermes-agent",
          model: "configured-model",
          auth: { type: "bearer", required: true },
          runtime: { mode: "server_agent", tool_execution: "server", split_runtime: false },
          features: {},
          endpoints: {},
        },
        toolsets: [],
        compatibility: { compatible: true, issues: [] },
      })),
    });
    const result = await handlers.get("oxlyc:hermes:probe")?.();
    expect(result).toEqual({
      status: "ready",
      version: "1.2.3",
      model: "configured-model",
      issues: [],
      features: {
        sessionContinuity: false,
        runSteer: false,
        toolProgressEvents: false,
        sessionChat: false,
        browserControl: false,
      },
    });
    expect(JSON.stringify(result)).not.toContain("Bearer");
  });

  it("distinguishes missing main-process configuration from network failure", async () => {
    registerHermesRuntimeIpc({
      probe: vi.fn(async () => { throw new HermesClientError("invalid-config", "API_SERVER_KEY is required"); }),
    });
    await expect(handlers.get("oxlyc:hermes:probe")?.()).resolves.toMatchObject({
      status: "unconfigured",
      issues: ["API_SERVER_KEY is required"],
    });
  });
});

it('routes installed preparation and updates through the portable host without trusting renderer targets', async () => {
  const portable = {
    enabled: () => true,
    status: vi.fn(() => ({ enabled: true, phase: 'ready' as const })),
    setSource: vi.fn(async (_source: unknown) => ({ enabled: true, phase: 'ready' as const, source: 'cnb' as const })),
    prepare: vi.fn(async () => ({ ok: true })),
    checkUpdate: vi.fn(async () => ({ channel: 'stable' as const, available: false,
      currentVersion: '0.22.5', latestVersion: '0.22.5', currentSha: 'a', latestSha: 'a', source: 'github' as const })),
    installUpdate: vi.fn(async (_emit: unknown) => ({ ok: true })),
  };
  registerHermesRuntimeIpc({ probe: vi.fn() }, portable);
  await expect(handlers.get('oxlyc:hermes:portable:source')?.({}, 'cnb')).resolves.toMatchObject({ source: 'cnb' });
  expect(portable.setSource).toHaveBeenCalledWith('cnb');
  for (const source of ['https://attacker.invalid/evil', { source: 'cnb' }, null, 'CNB'])
    expect(() => handlers.get('oxlyc:hermes:portable:source')?.({}, source)).toThrow('INVALID_RUNTIME_DOWNLOAD_SOURCE');
  expect(portable.setSource).toHaveBeenCalledTimes(1);
  await handlers.get('oxlyc:hermes:portable:prepare')?.();
  await handlers.get('oxlyc:hermes:portable:repair')?.();
  expect(portable.prepare.mock.calls).toEqual([[false], [true]]);
  await handlers.get('oxlyc:hermes:update:check')?.({}, 'latest');
  expect(portable.checkUpdate).toHaveBeenCalledWith('latest');
  await handlers.get('oxlyc:hermes:update:install')?.({ sender: { isDestroyed: () => false, send: vi.fn() } },
    { latestSha: 'forged', url: 'https://attacker.invalid/evil', channel: 'latest', action: 'install', distribution: 'portable', currentVersion: '' });
  expect(portable.installUpdate).toHaveBeenCalledWith(expect.any(Function), 'latest');
});

it('keeps legacy V7 update operations available without product activation', async () => {
  registerHermesRuntimeIpc({ probe: vi.fn() });
  await handlers.get('oxlyc:hermes:update:check')?.({}, 'stable');
  expect(checkHermesRuntimeUpdate).toHaveBeenCalledWith('stable');
  const target = { channel: 'stable', currentVersion: '', action: 'install', distribution: 'portable' };
  await handlers.get('oxlyc:hermes:update:install')?.({ sender: { isDestroyed: () => false, send: vi.fn() } }, target);
  expect(installHermesRuntimeUpdate).toHaveBeenCalledWith(target, expect.any(Function));
});
