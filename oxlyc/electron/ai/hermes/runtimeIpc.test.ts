import { beforeEach, describe, expect, it, vi } from "vitest";
import { HermesClientError } from "./types";
import { PortableRuntimeError } from './portable/manifest';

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

  it('explains a missing runtime on probe and webapp open while retaining diagnostic details', async () => {
    registerHermesRuntimeIpc({
      probe: async () => { throw new PortableRuntimeError('RUNTIME_DOWNLOAD_REQUIRED') },
      openWebapp: async () => { throw Error('RUNTIME_DOWNLOAD_REQUIRED') },
    })
    const steps = /Hermes.*AI 运行环境.*稳定.*检查更新.*下载绿色版/
    await expect(handlers.get('oxlyc:hermes:probe')?.()).resolves.toMatchObject({
      status: 'unavailable', issues: [expect.stringMatching(steps)], details: expect.stringContaining('RUNTIME_DOWNLOAD_REQUIRED'),
    })
    await expect(handlers.get('oxlyc:hermes:webapp:open')?.({}, 'p1')).rejects.toThrow(steps)
  })

  it('leaves unrelated Hermes errors intact even if the code appears in their details', async () => {
    const issue = new Error('Proxy diagnostic RUNTIME_DOWNLOAD_REQUIRED')
    registerHermesRuntimeIpc({
      probe: async () => { throw issue },
      openWebapp: async () => { throw issue },
    })
    await expect(handlers.get('oxlyc:hermes:probe')?.()).resolves.toMatchObject({ status: 'unavailable', issues: [issue.message] })
    await expect(handlers.get('oxlyc:hermes:webapp:open')?.({}, 'p1')).rejects.toBe(issue)
  })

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

it.each([
  ['stable', undefined, 'cnb'],
  ['stable', 'github', 'github'],
  ['stable', 'cnb', 'cnb'],
  ['latest', 'cnb', 'github'],
] as const)('reports the correct download source on a failed %s check with preference %s', async (channel, source, expected) => {
  registerHermesRuntimeIpc({ probe: vi.fn() }, {
    enabled: () => true,
    status: () => ({ enabled: true, phase: 'missing', source }),
    setSource: vi.fn(), prepare: vi.fn(), installUpdate: vi.fn(),
    checkUpdate: async () => { throw Error('offline') },
  });
  await expect(handlers.get('oxlyc:hermes:update:check')?.({}, channel)).resolves.toMatchObject({
    channel, source: expected, available: false, error: expect.stringContaining('offline'),
  });
});

it.each(['RUNTIME_DOWNGRADE_REJECTED', 'RUNTIME_CNB_REQUIRED'])('explains %s when the legacy source cannot serve an update', async code => {
  registerHermesRuntimeIpc({ probe: vi.fn() }, {
    enabled: () => true,
    status: () => ({ enabled: true, phase: 'ready', source: 'github' }),
    setSource: vi.fn(), prepare: vi.fn(), installUpdate: vi.fn(),
    checkUpdate: async () => { throw Error(code) },
  });
  await expect(handlers.get('oxlyc:hermes:update:check')?.({}, 'stable')).resolves.toMatchObject({
    source: 'github', available: false, error: expect.stringContaining('CNB'),
  });
});

it('keeps legacy V7 update operations available without product activation', async () => {
  registerHermesRuntimeIpc({ probe: vi.fn() });
  await handlers.get('oxlyc:hermes:update:check')?.({}, 'stable');
  expect(checkHermesRuntimeUpdate).toHaveBeenCalledWith('stable');
  const target = { channel: 'stable', currentVersion: '', action: 'install', distribution: 'portable' };
  await handlers.get('oxlyc:hermes:update:install')?.({ sender: { isDestroyed: () => false, send: vi.fn() } }, target);
  expect(installHermesRuntimeUpdate).toHaveBeenCalledWith(target, expect.any(Function));
});
