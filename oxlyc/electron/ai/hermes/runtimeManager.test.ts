import { HermesStartupDiagnostics } from './startupDiagnostics';
import { PassThrough } from 'node:stream';
import { EventEmitter } from "node:events";
import { spawn } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, rmSync, writeFileSync, readFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { describe, expect, it, vi } from "vitest";
vi.mock('./existingGateway', () => ({ existingHermesGateway: vi.fn(() => undefined) }));
import { existingHermesGateway } from './existingGateway';
import { assertHermesMcpDependencies } from './runtimeDependencies';
vi.mock('./runtimeDependencies', () => ({ assertHermesMcpDependencies: vi.fn(async () => undefined), assertHermesDesktopImports: vi.fn(async () => undefined), assertHermesGatewayConfiguration: vi.fn(async () => undefined) }));
vi.mock('./runtimeNetwork', () => ({ prepareHermesNetworkEnvironment: vi.fn(async (_python, env) => ({ ...env, NO_PROXY: 'localhost,127.0.0.1,::1' })) }));
import type { HermesClient } from "./client";
import { HermesClientError } from './types';
import { oxlycMcpServerName } from '../../capabilityCore/hermesMcpRegistration';
import {
  HermesRuntimeManager,
  resolveManagedHermesLaunch,
  safeHermesStartupDiagnostic,
  defaultLaunchChild,
  shouldShowHermesConsole,
  resolveManagedHermesWorkerExecutable,
} from "./runtimeManager";

// The canonical transport is private. Keep the test seam scoped to its RPC signature.
const canonicalTransport = HermesRuntimeManager.prototype as unknown as {
  requestCanonicalDesktopRpc: HermesRuntimeManager['requestProfileDesktopRpc'];
};

const readyProbe = {
  health: { status: "ok", platform: "hermes-agent", version: "test" },
  capabilities: {
    object: "hermes.api_server.capabilities",
    platform: "hermes-agent",
    auth: { type: "bearer", required: true },
    runtime: { mode: "server_agent", tool_execution: "server", split_runtime: false },
    features: { run_tool_mode_disabled: true },
    endpoints: {},
  },
  toolsets: [],
  compatibility: { compatible: true, issues: [] },
} as const;

it('authenticates an already running same-home gateway without spawning or owning its process', async () => {
  const discovery = vi.mocked(existingHermesGateway)
  discovery.mockReturnValue({ pid: 1234, baseUrl: 'http://127.0.0.1:8642/p/oxlyc' })
  const launchChild = vi.fn(), probe = vi.fn(async () => readyProbe), configs: unknown[] = []
  const manager = new HermesRuntimeManager({ env: {}, roleApiKeyResolver: () => 'same-profile-test-key', launchChild,
    clientFactory: config => { configs.push(config); return { probe } as unknown as HermesClient } })
  try {
    await manager.start(); await manager.createClient()
    expect(probe).toHaveBeenCalledOnce(); expect(launchChild).not.toHaveBeenCalled()
    expect(configs).toContainEqual({ baseUrl: 'http://127.0.0.1:8642/p/oxlyc', apiKey: 'same-profile-test-key' })
    await manager.suspendForUpdate(); expect(launchChild).not.toHaveBeenCalled()
  } finally { manager.stop(); discovery.mockReset() }
})

it('does not fall back to replacing an existing gateway when authentication fails', async () => {
  const discovery = vi.mocked(existingHermesGateway)
  discovery.mockReturnValue({ pid: 1234, baseUrl: 'http://127.0.0.1:8642/p/oxlyc' })
  const launchChild = vi.fn()
  const manager = new HermesRuntimeManager({ env: {}, roleApiKeyResolver: () => 'invalid-test-key', launchChild,
    clientFactory: () => ({ probe: async () => { throw new HermesClientError('unauthorized', 'rejected') } }) as unknown as HermesClient })
  try { await expect(manager.start()).rejects.toThrow('rejected'); expect(launchChild).not.toHaveBeenCalled() }
  finally { manager.stop(); discovery.mockReset() }
})

class FakeChild extends EventEmitter {
  pid = 42;
  stderr: PassThrough | null = null;
  killed = false;

  kill(): boolean {
    this.killed = true;
    return true;
  }
}

function createGatewayProfiles(root: string, count: number): void {
  for (let i = 0; i < count; i++) {
    const directory = path.join(root, 'profiles', `role-${i}`);
    mkdirSync(directory, { recursive: true });
    writeFileSync(path.join(directory, 'config.yaml'), 'mcp_servers: {}\n');
  }
}

it('reads picker metadata without starting or waiting for a cold Hermes settings backend', async () => {
  let cancel!: (reason: Error) => void;
  const preparation = new Promise<void>((_resolve, reject) => { cancel = reject; });
  const beforeStart = vi.fn(() => preparation);
  const manager = new HermesRuntimeManager({ beforeStart });
  expect(await manager.readConnectedModelOptions(8_000)).toBeUndefined();
  expect(beforeStart).not.toHaveBeenCalled();
  const startup = manager.requestProfileDesktopRpc('main', 'model.options', {}).catch(error => error);
  try {
    expect(beforeStart).toHaveBeenCalledOnce();
    expect(manager.startedDesktopRoutes()).toContainEqual(expect.objectContaining({ profile: 'main' }));
    expect(await manager.readConnectedModelOptions(8_000)).toBeUndefined();
  } finally {
    cancel(new Error('test complete'));
    await startup;
    manager.stop();
  }
});

describe("resolveManagedHermesLaunch", () => {
  it('reuses an MCP check once for the verified project runtime and rejects canceled or replaced preparations', async () => {
    const root = mkdtempSync(path.join(os.tmpdir(), 'oxlyc-bot-preflight-'));
    const env = { OXLYC_HERMES_PYTHON: path.join(root, 'python.exe'), OXLYC_HERMES_SOURCE_DIR: root, HERMES_HOME: root };
    const manager = new HermesRuntimeManager({ env, exists: () => true });
    const signal = new AbortController();
    try {
      const home = path.join(root, 'project');
      const launch = resolveManagedHermesLaunch({ env, exists: () => true })!;
      const child = manager['forHome'](home);
      const check = await manager.preflightProjectWebapp(home, signal.signal);
      expect(assertHermesMcpDependencies).toHaveBeenCalledWith(launch.command, expect.objectContaining({ HERMES_HOME: home }), signal.signal);
      expect(check?.consume(Symbol(), launch)).toBe(false);
      expect(check?.consume(child['runtimeGeneration'], { ...launch, command: 'different-runtime' })).toBe(false);
      expect(check?.consume(child['runtimeGeneration'], launch)).toBe(true);
      expect(check?.consume(child['runtimeGeneration'], launch)).toBe(false);
      const aborted = await manager.preflightProjectWebapp(home, signal.signal);
      signal.abort();
      expect(aborted?.consume(child['runtimeGeneration'], launch)).toBe(false);
      const previous = await manager.preflightProjectWebapp(home, new AbortController().signal);
      await child.suspendForUpdate();
      expect(previous?.consume(child['runtimeGeneration'], launch)).toBe(false);
    } finally { manager.stop(); rmSync(root, { recursive: true, force: true }); }
  });
  it('waits for an admitted settings backend before checking its sessions', async () => {
    let ready!: (value: Response) => void;
    const health = new Promise<Response>(resolve => { ready = resolve; });
    const fetch = vi.fn().mockReturnValueOnce(health).mockImplementation(async () => new Response('{}'));
    vi.stubGlobal('fetch', fetch);
    const child = Object.assign(new FakeChild(), { stopTree: vi.fn(async () => {}) });
    const manager = new HermesRuntimeManager({
      env: { OXLYC_HERMES_EXECUTABLE: path.resolve('test-hermes') }, exists: () => true,
      allocatePort: async () => 49152, launchChild: () => child,
    });
    const idle = vi.spyOn(manager, 'requestProfileDesktopRpc').mockResolvedValue({ sessions: [] });
    try {
      const opening = manager.requestProfileDesktopApi('main', { path: '/api/status' }).catch(error => error);
      await vi.waitFor(() => expect(fetch).toHaveBeenCalledOnce());
      const updating = manager.prepareForUpdate();
      await Promise.resolve();
      expect(idle).not.toHaveBeenCalled();
      expect(() => manager.assertPortableInvocationAllowed()).not.toThrow();
      ready(new Response('{}'));
      await Promise.all([opening, updating]);
      expect(idle).toHaveBeenCalledExactlyOnceWith('main', 'session.active_list', {}, 60_000);
      expect(child.stopTree).not.toHaveBeenCalled();
    } finally { ready(new Response('{}')); await manager.suspendForUpdate(); vi.unstubAllGlobals(); }
  });

  it('can switch and shut down while a settings RPC awaits preparation of the runtime', async () => {
    let ready!: () => void;
    const preparation = new Promise<void>(resolve => { ready = resolve; });
    const launchChild = vi.fn();
    const manager = new HermesRuntimeManager({ beforeStart: () => preparation, launchChild });
    try {
      const waiting = manager.requestProfileDesktopRpc('main', 'model.options', {}).catch(error => error);
      await manager.prepareForUpdate();
      await manager.suspendForUpdate();
      expect(await waiting).toHaveProperty('message', 'Hermes runtime is shutting down');
      manager.cancelUpdatePreparation();
      manager.resumeStartup();
      ready();
      await Promise.resolve();
      expect(launchChild).not.toHaveBeenCalled();
    } finally { ready(); manager.stop(); }
  });

  it('launches native project homes separately and stops every owned backend for updates', async () => {
    const children: Array<FakeChild & { stopTree: ReturnType<typeof vi.fn> }> = [];
    const launches: NodeJS.ProcessEnv[] = [];
    const commands: string[][] = [];
    const root = mkdtempSync(path.join(os.tmpdir(), 'oxlyc-project-bot-native-'));
    const environment = { HERMES_HOME: '/global-hermes', OXLYC_HERMES_EXECUTABLE: '/test/hermes', API_SERVER_KEY: 'host-connection-must-not-own-projects' };
    const manager = new HermesRuntimeManager({ env: environment, exists: () => true, allocatePort: async () => 49152,
      clientFactory: () => ({ probe: vi.fn(async () => readyProbe) }) as unknown as HermesClient,
      launchChild: (launch, env) => {
        commands.push(launch.args);
        launches.push(env);
        const child = Object.assign(new FakeChild(), { stopTree: vi.fn(async () => undefined) });
        children.push(child); return child;
      } });
    vi.stubGlobal('fetch', vi.fn(async () => new Response(JSON.stringify({ ready: true }))));
    try {
      const a = path.join(root, 'project-a/native'), b = path.join(root, 'project-b/native');
      await manager.requestHomeDesktopApi(a, 'film-director', { path: '/api/status' });
      await manager.requestHomeDesktopApi(a, 'film-director', { path: '/api/status' });
      await manager.requestHomeDesktopApi(b, 'film-director', { path: '/api/status' });
      expect(launches.map(env => env.HERMES_HOME)).toEqual([a, a, b, b]);
      expect(commands.filter(args => args.includes('gateway'))).toEqual([
        ['--profile', 'default', 'gateway', 'run', '--external-supervisor', '--quiet'],
        ['--profile', 'default', 'gateway', 'run', '--external-supervisor', '--quiet'],
      ]);
      expect(commands.map(args => args.includes('gateway') ? 'gateway' : 'desktop')).toEqual(['gateway', 'desktop', 'gateway', 'desktop']);
      expect(launches.map(env => env.HERMES_GATEWAY_LOCK_DIR)).toEqual([a, a, b, b].map(home => path.join(home, 'cache/gateway-locks')));
      expect(launches.map(env => env.TEMP)).toEqual([a, a, b, b].map(home => path.join(home, 'cache/temp')));
      expect(launches.every(env => env.API_SERVER_KEY !== environment.API_SERVER_KEY)).toBe(true);
      expect(launches.every(env => env.TMP === env.TEMP && env.TMPDIR === env.TEMP)).toBe(true);
      expect(environment.HERMES_HOME).toBe('/global-hermes');
      const rpc = vi.spyOn(HermesRuntimeManager.prototype, 'requestProfileDesktopRpc')
        .mockResolvedValue({ sessions: [{ status: 'working' }] });
      try {
        await expect(manager.prepareForUpdate()).rejects.toThrow('BOT 仍有运行中或排队');
        expect(children.every(child => child.stopTree.mock.calls.length === 0)).toBe(true);
        await manager.requestHomeDesktopApi(a, 'film-director', { path: '/api/status' });
        rpc.mockResolvedValue({ sessions: [{ status: 'idle' }] });
        await manager.prepareForUpdate();
        await expect(manager.requestHomeDesktopApi(b, 'film-director', { path: '/api/status' })).rejects.toThrow('正在切换版本');
        await expect(manager.requestProfileDesktopApi('oxlyc', { path: '/api/status' })).rejects.toThrow('正在切换版本');
      } finally { manager.cancelUpdatePreparation(); rpc.mockRestore(); }
      await manager.suspendForUpdate();
      expect(children.every(child => child.stopTree.mock.calls.length === 1)).toBe(true);
    } finally { manager.stop(); vi.unstubAllGlobals(); rmSync(root, { recursive: true, force: true }); }
  });
  it('blocks project chat delivery when its official gateway cannot become ready', async () => {
    const root = mkdtempSync(path.join(os.tmpdir(), 'oxlyc-project-authority-failure-'));
    const child = Object.assign(new FakeChild(), { stopTree: vi.fn(async () => undefined) });
    const launchChild = vi.fn(() => child);
    const manager = new HermesRuntimeManager({
      env: { OXLYC_HERMES_EXECUTABLE: '/test/hermes' }, exists: () => true,
      allocatePort: async () => 49152, launchChild,
      clientFactory: () => ({ probe: async () => { throw new HermesClientError('incompatible', 'authority unavailable'); } }) as unknown as HermesClient,
    });
    const rpc = vi.spyOn(HermesRuntimeManager.prototype, 'requestProfileDesktopRpc');
    try {
      await expect(manager.requestHomeDesktopRpc(root, 'film-director', 'session.submit', { text: 'dispatch' })).rejects.toThrow('authority unavailable');
      expect(rpc).not.toHaveBeenCalled();
      expect(launchChild).toHaveBeenCalledOnce();
      expect(child.stopTree).toHaveBeenCalledOnce();
    } finally { rpc.mockRestore(); await manager.suspendForUpdate(); rmSync(root, { recursive: true, force: true }); }
  });
  it('keeps slow model-directory reads out of the project session authority and strips its session id', async () => {
    const root = mkdtempSync(path.join(os.tmpdir(), 'oxlyc-project-catalog-'));
    const manager = new HermesRuntimeManager();
    let release!: (value: unknown) => void;
    const start = vi.spyOn(HermesRuntimeManager.prototype, 'start').mockResolvedValue();
    const catalog = vi.spyOn(HermesRuntimeManager.prototype, 'requestProfileDesktopRpc')
      .mockImplementation(() => new Promise(resolve => { release = resolve; }));
    const authority = vi.spyOn(canonicalTransport, 'requestCanonicalDesktopRpc').mockResolvedValue({ control: {} });
    try {
      const pending = manager.requestHomeDesktopRpc(root, 'film-director', 'model.options', { session_id: 'owned', profile: 'film-director', refresh: true }, 15000);
      await vi.waitFor(() => expect(catalog).toHaveBeenCalledWith('film-director', 'model.options', { profile: 'film-director', refresh: true }, 15000));
      expect(catalog.mock.instances[0]).toHaveProperty('env.HERMES_HOME', root);
      await expect(manager.requestHomeDesktopRpc(root, 'film-director', 'session.control.read', { session_id: 'owned' })).resolves.toEqual({ control: {} });
      expect(authority).toHaveBeenCalledWith('film-director', 'session.control.read', { session_id: 'owned' }, undefined);
      release({ providers: [] }); await pending;
    } finally { start.mockRestore(); catalog.mockRestore(); authority.mockRestore(); await manager.suspendForUpdate(); rmSync(root, { recursive: true, force: true }); }
  });
  it('keeps profile editing independent of stalled chat controls without replaying writes', async () => {
    const root = mkdtempSync(path.join(os.tmpdir(), 'oxlyc-profile-settings-'));
    const manager = new HermesRuntimeManager();
    const start = vi.spyOn(HermesRuntimeManager.prototype, 'start').mockResolvedValue();
    const settings = vi.spyOn(HermesRuntimeManager.prototype, 'requestProfileDesktopRpc').mockResolvedValue({ ok: true });
    let release!: (value: unknown) => void;
    const authority = vi.spyOn(canonicalTransport, 'requestCanonicalDesktopRpc')
      .mockImplementation(() => new Promise(resolve => { release = resolve; }));
    try {
      const a = path.join(root, 'a'), b = path.join(root, 'b');
      const control = manager.requestHomeDesktopRpc(a, 'film-director', 'session.control.read', { session_id: 'owned' });
      await vi.waitFor(() => expect(authority).toHaveBeenCalledOnce());
      for (const home of [a, b]) {
        for (const method of ['profiles.describe', 'profiles.configure', 'profiles.get_asset', 'profiles.set_asset']) {
          const params = { name: 'film-director', profile: 'film-director' };
          await expect(manager.requestHomeDesktopRpc(home, 'oxlyc', method, params)).resolves.toEqual({ ok: true });
          expect(settings).toHaveBeenLastCalledWith('oxlyc', method, params, 30_000);
          expect(settings.mock.instances.at(-1)).toHaveProperty('env.HERMES_HOME', home);
        }
      }
      settings.mockRejectedValueOnce(new Error('write outcome unknown'));
      await expect(manager.requestHomeDesktopRpc(a, 'oxlyc', 'profiles.configure', { name: 'film-director' }, 2_000))
        .rejects.toThrow('write outcome unknown');
      expect(settings).toHaveBeenCalledTimes(9);
      expect(settings).toHaveBeenLastCalledWith('oxlyc', 'profiles.configure', { name: 'film-director' }, 2_000);
      expect(authority).toHaveBeenCalledOnce();
      release({ control: {} }); await control;
      authority.mockResolvedValue({});
      for (const method of ['profiles.list', 'session.list', 'session.create', 'bot_relay.send', 'groups.list']) {
        await manager.requestHomeDesktopRpc(a, 'film-director', method, {});
        expect(authority).toHaveBeenLastCalledWith('film-director', method, {}, undefined);
      }
      expect(settings).toHaveBeenCalledTimes(9);
    } finally { start.mockRestore(); settings.mockRestore(); authority.mockRestore(); await manager.suspendForUpdate(); rmSync(root, { recursive: true, force: true }); }
  });
  it('allows a cold Desktop backend to warm past 25 seconds', async () => {
    vi.useFakeTimers();
    const readyAt = Date.now() + 66_000;
    const child = Object.assign(new FakeChild(), { stopTree: vi.fn(async () => undefined) });
    const manager = new HermesRuntimeManager({
      env: { OXLYC_HERMES_EXECUTABLE: '/test/hermes' }, exists: () => true,
      allocatePort: async () => 49152, launchChild: () => child,
    });
    vi.stubGlobal('fetch', vi.fn(async () => new Response(JSON.stringify({ ready: true }), {
      status: Date.now() >= readyAt ? 200 : 503,
    })));
    try {
      let completed = false;
      const request = manager.requestProfileDesktopApi('oxlyc', { path: '/api/status' })
        .then(value => { completed = true; return value; });
      await vi.advanceTimersByTimeAsync(30_000);
      expect(completed).toBe(false);
      expect(child.stopTree).not.toHaveBeenCalled();
      await vi.advanceTimersByTimeAsync(37_000);
      expect(await request).toEqual({ ready: true });
    } finally {
      await manager.suspendForUpdate();
      vi.unstubAllGlobals(); vi.useRealTimers();
    }
  });

  it.each([
    { roles: 7, discoveryMs: 66_000 },
    { roles: 34, discoveryMs: 310_000 },
  ])('lets $roles configured roles finish cold MCP discovery in $discoveryMs ms', async ({ roles, discoveryMs }) => {
    const root = mkdtempSync(path.join(os.tmpdir(), 'oxlyc-mcp-cold-start-'));
    createGatewayProfiles(root, roles);
    vi.useFakeTimers();
    const readyAt = Date.now() + discoveryMs;
    const child = Object.assign(new FakeChild(), { stopTree: vi.fn(async () => undefined) });
    const manager = new HermesRuntimeManager({
      env: { OXLYC_HERMES_EXECUTABLE: '/test/hermes', HERMES_HOME: root }, homeDir: root,
      exists: () => true, allocatePort: async () => 49152, launchChild: () => child,
      clientFactory: () => ({ probe: async () => {
        if (Date.now() < readyAt) throw new HermesClientError('network', 'not listening yet');
        return readyProbe;
      } }) as unknown as HermesClient,
    });
    try {
      let completed = false;
      const startup = manager.start().then(() => { completed = true; });
      await vi.advanceTimersByTimeAsync(discoveryMs - 1_000);
      expect(completed).toBe(false);
      expect(child.stopTree).not.toHaveBeenCalled();
      let switchPrepared = false;
      const update = manager.prepareForUpdate().then(() => { switchPrepared = true; });
      await vi.advanceTimersByTimeAsync(500);
      expect(switchPrepared).toBe(false);
      await vi.advanceTimersByTimeAsync(2_000);
      await Promise.all([startup, update]);
      expect(completed).toBe(true);
      expect(() => manager.assertPortableInvocationAllowed()).toThrow('正在切换版本');
      expect(child.stopTree).not.toHaveBeenCalled();
    } finally {
      await manager.suspendForUpdate(); vi.useRealTimers();
      rmSync(root, { recursive: true, force: true });
    }
  });

  it.each([
    { roles: 0, timeout: 1_000, expectedMs: 1_000 },
    { roles: 0, timeout: undefined, expectedMs: 120_000 },
    { roles: 80, timeout: undefined, expectedMs: 900_000 },
  ])('aborts stalled readiness at $expectedMs ms and stops its child', async ({ roles, timeout, expectedMs }) => {
    const root = mkdtempSync(path.join(os.tmpdir(), 'oxlyc-mcp-startup-bound-'));
    createGatewayProfiles(root, roles);
    vi.useFakeTimers();
    const child = Object.assign(new FakeChild(), { stopTree: vi.fn(async () => undefined) });
    let signal: AbortSignal | undefined;
    const manager = new HermesRuntimeManager({
      env: { OXLYC_HERMES_EXECUTABLE: '/test/hermes', HERMES_HOME: root }, homeDir: root,
      exists: () => true, allocatePort: async () => 49152, launchChild: () => child, startupTimeoutMs: timeout,
      clientFactory: () => ({ probe: (value: AbortSignal) => new Promise((_resolve, reject) => {
        signal = value; value.addEventListener('abort', () => reject(new Error('cancelled')), { once: true });
      }) }) as unknown as HermesClient,
    });
    try {
      const failed = manager.start().catch(error => error);
      await vi.advanceTimersByTimeAsync(expectedMs + 1);
      expect((await failed).message).toContain(`did not become ready in time (${expectedMs / 1000}s)`);
      expect(signal?.aborted).toBe(true);
      expect(child.stopTree).toHaveBeenCalledOnce();
    } finally {
      await manager.suspendForUpdate(); vi.useRealTimers();
      rmSync(root, { recursive: true, force: true });
    }
  });

  it('waits for startup before handing out clients and stops its process tree before an update', async () => {
    let ready!: () => void;
    const readiness = new Promise<void>((resolve) => { ready = resolve; });
    const child = Object.assign(new FakeChild(), { stopTree: vi.fn(async () => undefined) });
    const manager = new HermesRuntimeManager({
      env: { OXLYC_HERMES_EXECUTABLE: '/test/hermes' }, exists: () => true,
      allocatePort: async () => 49152, launchChild: () => child,
      clientFactory: () => ({ probe: async () => { await readiness; return readyProbe; } }) as unknown as HermesClient,
    });
    const start = manager.start();
    await vi.waitFor(() => expect((manager as unknown as { child?: unknown }).child).toBe(child));
    let clientReturned = false;
    const pendingClient = manager.createClient().then(() => { clientReturned = true; });
    await Promise.resolve();
    expect(clientReturned).toBe(false);
    ready();
    await Promise.all([start, pendingClient]);
    await manager.suspendForUpdate();
    expect(child.stopTree).toHaveBeenCalledOnce();
    await expect(manager.createClient()).rejects.toThrow('shutting down');
  });
  it('waits for desktop accounts and MCP before starting a gateway for an early AI request', async () => {
    let ready!: () => void;
    const prerequisites = new Promise<void>(resolve => { ready = resolve; });
    const child = Object.assign(new FakeChild(), { stopTree: vi.fn(async () => undefined) });
    const launchChild = vi.fn(() => child);
    const manager = new HermesRuntimeManager({
      beforeStart: () => prerequisites,
      env: { OXLYC_HERMES_EXECUTABLE: '/test/hermes' }, exists: () => true,
      allocatePort: async () => 49152, launchChild,
      clientFactory: () => ({ probe: async () => readyProbe }) as unknown as HermesClient,
    });
    try {
      const pending = [manager.start(), manager.createClient()];
      await Promise.resolve();
      expect(launchChild).not.toHaveBeenCalled();
      ready();
      await Promise.all(pending);
      expect(launchChild).toHaveBeenCalledOnce();
    } finally { ready(); await manager.suspendForUpdate(); }
  });
  it('does not launch Hermes if startup MCP configuration preparation fails', async () => {
    const root = mkdtempSync(path.join(os.tmpdir(), 'oxlyc-startup-mcp-fail-'));
    mkdirSync(path.join(root, 'profiles', 'film-director', 'config.yaml'), { recursive: true });
    const launchChild = vi.fn(() => new FakeChild() as never);
    const manager = new HermesRuntimeManager({
      env: { OXLYC_HERMES_EXECUTABLE: '/test/hermes', HERMES_HOME: root },
      homeDir: root, exists: () => true, allocatePort: async () => 49152,
      launchChild, clientFactory: () => ({ probe: vi.fn(async () => readyProbe) }) as unknown as HermesClient,
    });
    try {
      await expect(manager.start()).rejects.toThrow();
      expect(launchChild).not.toHaveBeenCalled();
    } finally {
      manager.stop();
      rmSync(root, { recursive: true, force: true });
    }
  });
  it('migrates all existing profile bridges before launching, without opening a project', async () => {
    const root = mkdtempSync(path.join(os.tmpdir(), 'oxlyc-startup-mcp-'));
    const files = ['cinematographer', 'film-director'].map((profile) => {
      const file = path.join(root, 'profiles', profile, 'config.yaml');
      mkdirSync(path.dirname(file), { recursive: true });
      writeFileSync(file, 'platform_toolsets:\n  api_server:\n    - oxlyc\nmcp_servers:\n  oxlyc:\n    url: "http://127.0.0.1:49152/mcp"\n    enabled: true\n');
      return { profile, file };
    });
    const launchChild = vi.fn(() => {
      for (const { profile, file } of files) {
        const text = readFileSync(file, 'utf8');
        expect(text).toContain(`  ${oxlycMcpServerName(profile)}:`);
        expect(text).toContain(`    - ${oxlycMcpServerName(profile)}`);
        expect(text).not.toMatch(/^ {2}oxlyc:/m);
      }
      return new FakeChild() as never;
    });
    const manager = new HermesRuntimeManager({
      env: { OXLYC_HERMES_EXECUTABLE: '/test/hermes', HERMES_HOME: root },
      homeDir: root, exists: () => true, allocatePort: async () => 49152,
      launchChild, clientFactory: () => ({ probe: vi.fn(async () => readyProbe) }) as unknown as HermesClient,
    });
    try {
      await manager.start();
      expect(launchChild).toHaveBeenCalledTimes(1);
    } finally {
      manager.stop();
      rmSync(root, { recursive: true, force: true });
    }
  });
  it("builds a source runtime command without using PATH", () => {
    const source = path.resolve("C:/hermes-source");
    const python = path.resolve("C:/python/python.exe");
    const launch = resolveManagedHermesLaunch({
      env: {
        OXLYC_HERMES_PROFILE: "oxlyc",
        OXLYC_HERMES_SOURCE_DIR: source,
        OXLYC_HERMES_PYTHON: python,
      },
      exists: (candidate) => candidate === source || candidate === python,
    });
    expect(launch).toEqual({
      command: python,
      args: ["-m", "hermes_cli.main", "--profile", "default", "gateway", "run", "--external-supervisor", "--quiet"],
      cwd: source,
      pythonPathEntry: source,
    });
  });

  it("adds the exact updated editable source cache to PYTHONPATH", () => {
    const runtimeRoot = mkdtempSync(path.join(os.tmpdir(), "oxlyc-hermes-runtime-"));
    try {
      const venvRoot = path.join(runtimeRoot, "hermes-venv");
      const python = path.join(venvRoot, "Scripts", "python.exe");
      const sha = "1cb3ab617363ffab9e55239a7d2ab0d6f9c10473";
      const source = path.join(runtimeRoot, "hermes-agent-sources", sha);
      mkdirSync(path.dirname(python), { recursive: true });
      mkdirSync(source, { recursive: true });
      writeFileSync(python, "");
      writeFileSync(path.join(venvRoot, ".oxlyc-hermes-runtime-update.json"), JSON.stringify({ sha, version: "0.21.0" }));

      const launch = resolveManagedHermesLaunch({
        env: {
          OXLYC_HERMES_PROFILE: "oxlyc",
          OXLYC_HERMES_PYTHON: python,
          OXLYC_HERMES_SOURCE_DIR: path.resolve("C:/different-checkout"),
        },
        exists: (candidate) => candidate === python || candidate === source || candidate === path.resolve("C:/different-checkout"),
      });

      expect(launch?.cwd).toBe(source);
      expect(launch?.pythonPathEntry).toBe(source);
    } finally {
      rmSync(runtimeRoot, { recursive: true, force: true });
    }
  });

  it("discovers the official Windows LOCALAPPDATA managed venv before fallback locations", () => {
    const localAppData = path.resolve("C:/Users/crew/AppData/Local");
    const root = path.join(localAppData, "hermes", "hermes-agent");
    const python = path.join(root, "venv", "Scripts", "python.exe");
    const launch = resolveManagedHermesLaunch({
      env: { LOCALAPPDATA: localAppData },
      platform: "win32",
      homeDir: path.resolve("C:/Users/crew"),
      cwd: path.resolve("C:/oxlyc"),
      exists: (candidate) => candidate === root || candidate === python,
    });
    expect(launch?.command).toBe(python);
    expect(launch?.args).toContain("default");
  });
});

describe("safeHermesStartupDiagnostic", () => {
  it('recognizes the upstream multiplexer guard without displaying arbitrary logs', () => {
    expect(safeHermesStartupDiagnostic('only the default profile can run the multiplexer\nAPI_KEY=secret')).toContain('必须由 default 启动');
    expect(safeHermesStartupDiagnostic('only the default profile can run the multiplexer\nAPI_KEY=secret')).not.toContain('secret');
  });
  it('surfaces import identifiers while omitting arbitrary stderr and credentials', () => {
    expect(safeHermesStartupDiagnostic("NameError: name 'Path' is not defined\ntoken=secret")).toBe('Hermes 后端加载失败：NameError（Path 未定义）')
    expect(safeHermesStartupDiagnostic("ModuleNotFoundError: No module named 'mcp'\nkey=secret")).toBe('Hermes 后端依赖无法加载：mcp')
  })
  it("recognizes actionable startup failures without returning arbitrary stderr", () => {
    expect(safeHermesStartupDiagnostic("WARNING API Server: aiohttp not installed")).toBe(
      "Hermes API Server dependency aiohttp is not installed",
    );
    expect(safeHermesStartupDiagnostic("Error: Profile 'oxlyc' does not exist. token=secret")).toBe(
      "Profile 'oxlyc' does not exist",
    );
    expect(safeHermesStartupDiagnostic("provider key sk-private-value")).toBeUndefined();
  });
});

describe("HermesRuntimeManager", () => {
  it("pins task workers to the managed venv despite an inherited foreign Hermes override", async () => {
    const python = path.resolve("D:/影视 项目/runtime/Scripts/python.exe");
    const hermes = path.join(path.dirname(python), "hermes.exe");
    let spawnedEnv: NodeJS.ProcessEnv | undefined;
    const manager = new HermesRuntimeManager({
      env: { OXLYC_HERMES_PYTHON: python, HERMES_BIN: "C:/foreign/hermes.exe", PATH: "C:/foreign" },
      platform: "win32",
      exists: (candidate) => candidate === python || candidate === hermes,
      allocatePort: async () => 49_152,
      launchChild: (_launch, env) => { spawnedEnv = env; return new FakeChild(); },
      clientFactory: () => ({ probe: vi.fn(async () => readyProbe) }) as unknown as HermesClient,
    });
    try {
      await manager.start();
      expect(spawnedEnv?.HERMES_BIN).toBe(hermes);
      expect(spawnedEnv?.PATH).toBe("C:/foreign");
    } finally { manager.stop(); }
  });

  it("owns a loopback sidecar with an in-memory random key and stops only that child", async () => {
    const executable = path.resolve("C:/Hermes/hermes.exe");
    const child = new FakeChild();
    let spawnedEnv: NodeJS.ProcessEnv | undefined;
    const launchChild = vi.fn((_launch, env: NodeJS.ProcessEnv) => {
      spawnedEnv = env;
      return child;
    });
    const seenConfigs: Array<{ baseUrl: string; apiKey: string }> = [];
    const manager = new HermesRuntimeManager({
      env: { OXLYC_HERMES_EXECUTABLE: executable, OXLYC_HERMES_PROFILE: "oxlyc" },
      exists: (candidate) => candidate === executable,
      allocatePort: async () => 49_152,
      launchChild,
      clientFactory: (config) => {
        seenConfigs.push(config);
        return { probe: vi.fn(async () => readyProbe) } as unknown as HermesClient;
      },
    });

    await manager.start();
    expect(launchChild).toHaveBeenCalledOnce();
    expect(spawnedEnv?.API_SERVER_HOST).toBe("127.0.0.1");
    expect(spawnedEnv?.HERMES_BIN).toBe(executable);
    expect(spawnedEnv?.API_SERVER_PORT).toBe("49152");
    expect(spawnedEnv?.API_SERVER_KEY).toMatch(/^[A-Za-z0-9_-]{40,}$/);
    expect(seenConfigs[0]).toEqual({
      baseUrl: "http://127.0.0.1:49152/p/oxlyc",
      apiKey: spawnedEnv?.API_SERVER_KEY,
    });

    manager.stop();
    expect(child.killed).toBe(true);
  });

  it("waits for the old sidecar to exit before starting a replacement", async () => {
    const executable = path.resolve("C:/Hermes/hermes.exe");
    const events: string[] = [];
    let launchCount = 0;
    const manager = new HermesRuntimeManager({
      env: { OXLYC_HERMES_EXECUTABLE: executable, OXLYC_HERMES_PROFILE: "oxlyc" },
      exists: (candidate) => candidate === executable,
      allocatePort: async () => 49_152 + launchCount,
      launchChild: () => {
        launchCount += 1;
        events.push(`spawn-${launchCount}`);
        const child = new FakeChild();
        if (launchCount === 1) {
          child.kill = () => {
            events.push("kill-1");
            queueMicrotask(() => {
              events.push("exit-1");
              child.emit("exit", 0);
            });
            return true;
          };
        }
        return child;
      },
      clientFactory: () => ({ probe: vi.fn(async () => readyProbe) }) as unknown as HermesClient,
    });

    await manager.start();
    await manager.restart();

    expect(events).toEqual(["spawn-1", "kill-1", "exit-1", "spawn-2"]);
    manager.stop();
  });

  it("keeps externally managed API configuration as a no-spawn fallback", async () => {
    const launchChild = vi.fn();
    const clientFactory = vi.fn(
      (config) =>
        ({
          probe: vi.fn(async () => readyProbe),
          baseUrl: config.baseUrl,
        }) as unknown as HermesClient,
    );
    const manager = new HermesRuntimeManager({
      env: {
        API_SERVER_HOST: "127.0.0.1",
        API_SERVER_PORT: "8642",
        API_SERVER_KEY: "external-secret",
        OXLYC_HERMES_PROFILE: "worker",
      },
      launchChild,
      clientFactory,
    });

    await manager.createClient();
    expect(launchChild).not.toHaveBeenCalled();
    expect(clientFactory).toHaveBeenCalledWith({
      baseUrl: "http://127.0.0.1:8642/p/worker",
      apiKey: "external-secret",
    });
  });

  it("starts, probes, authenticates, and stops a real loopback child process", async () => {
    const fakeHermesServer = String.raw`
      const http = require("node:http");
      const key = process.env.API_SERVER_KEY;
      const json = (res, body, status = 200) => {
        res.writeHead(status, { "content-type": "application/json" });
        res.end(JSON.stringify(body));
      };
      const server = http.createServer((req, res) => {
        if (req.headers.authorization !== "Bearer " + key) return json(res, { message: "unauthorized" }, 401);
        if (req.url.endsWith("/health")) return json(res, { status: "ok", platform: "hermes-agent", version: "fake" });
        if (req.url.endsWith("/v1/capabilities")) return json(res, {
          object: "hermes.api_server.capabilities",
          platform: "hermes-agent",
          auth: { type: "bearer", required: true },
          runtime: { mode: "server_agent", tool_execution: "server", split_runtime: false },
          features: {
            run_submission: true,
            run_status: true,
            run_events_sse: true,
            run_stop: true,
            run_tool_mode_disabled: true
          },
          endpoints: {}
        });
        if (req.url.endsWith("/v1/toolsets")) return json(res, { object: "list", data: [] });
        return json(res, { message: "not found" }, 404);
      });
      server.listen(Number(process.env.API_SERVER_PORT), "127.0.0.1");
      process.on("SIGTERM", () => server.close(() => process.exit(0)));
    `;
    const manager = new HermesRuntimeManager({
      env: { OXLYC_HERMES_EXECUTABLE: process.execPath, OXLYC_HERMES_PROFILE: "oxlyc" },
      exists: existsSync,
      launchChild: (_launch, env) =>
        spawn(process.execPath, ["-e", fakeHermesServer], {
          env,
          stdio: ["ignore", "ignore", "pipe"],
          windowsHide: true,
        }),
      startupTimeoutMs: 5_000,
    });

    try {
      await expect(manager.probe()).resolves.toMatchObject({
        health: { status: "ok", version: "fake" },
        compatibility: { compatible: true },
      });
    } finally {
      manager.stop();
    }
  });

  it("enables GATEWAY_MULTIPLEX_PROFILES and builds per-role clients", async () => {
    const seenConfigs: Array<{ baseUrl: string; apiKey: string }> = [];
    let spawnedEnv: NodeJS.ProcessEnv | undefined;
    const launchChild = vi.fn((_launch: unknown, env: NodeJS.ProcessEnv) => {
      spawnedEnv = env;
      const child = new FakeChild();
      return child as never;
    });
    const manager = new HermesRuntimeManager({
      env: { OXLYC_HERMES_EXECUTABLE: "/opt/hermes/bin/hermes", OXLYC_HERMES_PROFILE: "oxlyc" },
      exists: (candidate) => candidate === "/opt/hermes/bin/hermes" || candidate.startsWith("/tmp/oxlyc-role-home/.hermes/profiles"),
      allocatePort: async () => 49_152,
      homeDir: "/tmp/oxlyc-role-home",
      launchChild,
      clientFactory: (config) => {
        seenConfigs.push(config);
        return { probe: vi.fn(async () => readyProbe) } as unknown as HermesClient;
      },
      roleApiKeyResolver: (roleId) => `role-key-${roleId}-long-enough-123`,
    });

    const roleClient = await manager.createClientForRole("director");
    expect(spawnedEnv?.GATEWAY_MULTIPLEX_PROFILES).toBe("1");
    expect(seenConfigs).toContainEqual({
      baseUrl: "http://127.0.0.1:49152/p/film-director",
      apiKey: "role-key-director-long-enough-123",
    });
    expect(roleClient).toBeDefined();
    manager.stop();
  });
});

describe("resolveManagedHermesWorkerExecutable", () => {
  it.each(["linux", "darwin"] as const)("uses the %s venv CLI without a machine-specific path", (platform) => {
    const command = path.resolve("/opt/project/runtime/bin/python");
    const hermes = path.join(path.dirname(command), "hermes");
    expect(resolveManagedHermesWorkerExecutable(
      { command, args: ["-m", "hermes_cli.main"] }, platform, (candidate) => candidate === hermes,
    )).toBe(hermes);
  });

  it("rejects a missing managed CLI instead of using the globally installed Hermes", () => {
    expect(() => resolveManagedHermesWorkerExecutable(
      { command: path.resolve("D:/runtime/Scripts/python.exe"), args: ["-m", "hermes_cli.main"] },
      "win32", () => false,
    )).toThrow("Managed Hermes worker executable must be an existing absolute file path");
  });
});

describe("shouldShowHermesConsole", () => {
  it("默认不显示 Hermes 控制台窗口（未设置开关）", () => {
    expect(shouldShowHermesConsole({})).toBe(false);
    expect(shouldShowHermesConsole({ OXLYC_HERMES_SHOW_CONSOLE: "0" })).toBe(false);
    expect(shouldShowHermesConsole({ OXLYC_HERMES_SHOW_CONSOLE: "false" })).toBe(false);
  });

  it("设置 OXLYC_HERMES_SHOW_CONSOLE=1 时显示控制台窗口", () => {
    expect(shouldShowHermesConsole({ OXLYC_HERMES_SHOW_CONSOLE: "1" })).toBe(true);
    expect(shouldShowHermesConsole({ OXLYC_HERMES_SHOW_CONSOLE: " 1 " })).toBe(true);
  });
});

describe("defaultLaunchChild", () => {
  it("默认隐藏窗口并保留 stderr pipe（采集启动诊断）", async () => {
    const child = defaultLaunchChild(
      { command: process.execPath, args: ["-e", "process.exit(0)"] },
      {},
    );
    // 隐藏模式使用 pipe，stderr 应可读；等进程退出避免悬挂。
    expect(child.stderr).not.toBeNull();
    await new Promise((resolve) => child.once("exit", resolve));
  });

  it("开启开关时把 stdio 透传到控制台（stderr 为 null）", async () => {
    const child = defaultLaunchChild(
      { command: process.execPath, args: ["-e", "process.exit(0)"] },
      { OXLYC_HERMES_SHOW_CONSOLE: "1" },
    );
    // 显示窗口时使用 inherit，stdout/stderr 不再走 pipe，故为 null。
    expect(child.stderr).toBeNull();
    await new Promise((resolve) => child.once("exit", resolve));
  });
});

describe('portable runtime lifecycle boundary', () => {
  it('allows the official pause helper in its maintenance scope while external helpers remain blocked', async () => {
    const root = mkdtempSync(path.join(os.tmpdir(), 'dopi-portable-drain-gate-'));
    const child = Object.assign(new FakeChild(), { stopTree: vi.fn(async () => undefined) });
    const manager = new HermesRuntimeManager({
      env: { OXLYC_HERMES_PYTHON: path.resolve(root, 'python.exe'), OXLYC_HERMES_SOURCE_DIR: root, HERMES_HOME: root }, homeDir: root,
      exists: () => true, allocatePort: async () => 49152, launchChild: () => child,
      clientFactory: () => ({ probe: async () => readyProbe }) as unknown as HermesClient });
    const pauseModule = await import('./runtimeUpdatePause');
    const pause = vi.spyOn(pauseModule, 'pauseOwnedHermesForUpdate').mockImplementation(async () => {
      manager.assertPortableInvocationAllowed();
      await Promise.resolve();
      manager.assertPortableInvocationAllowed();
    });
    try {
      await manager.start();
      manager.assertPortableInvocationAllowed();
      await manager.prepareForUpdate();
      expect(() => manager.assertPortableInvocationAllowed()).toThrow('正在切换版本');
      await manager.pauseForUpdate();
      expect(pause).toHaveBeenCalledOnce();
      expect(() => manager.assertPortableInvocationAllowed()).toThrow('正在切换版本');
      manager.cancelUpdatePreparation();
      manager.assertPortableInvocationAllowed();
    } finally { pause.mockRestore(); await manager.suspendForUpdate(); rmSync(root, { recursive: true, force: true }); }
  });

  it('keeps public task admission closed throughout validation and revokes its async context before commit', async () => {
    const root = mkdtempSync(path.join(os.tmpdir(), 'dopi-portable-validation-gate-'));
    let release!: () => void, entered!: () => void, runDeferred!: () => void;
    const hold = new Promise<void>(resolve => { release = resolve; });
    const started = new Promise<void>(resolve => { entered = resolve; });
    const delayed = new Promise<void>(resolve => { runDeferred = resolve; });
    let lateRequest!: Promise<unknown>;
    const child = Object.assign(new FakeChild(), { stopTree: vi.fn(async () => undefined) });
    const manager = new HermesRuntimeManager({ beforeStart: async () => { throw new Error('production startup gate reached'); },
      env: { OXLYC_HERMES_EXECUTABLE: '/test/hermes', HERMES_HOME: root }, homeDir: root,
      exists: () => true, allocatePort: async () => 49152, launchChild: () => child,
      clientFactory: () => ({ probe: async () => readyProbe }) as unknown as HermesClient });
    const verify = vi.spyOn(manager, 'verifyUpdateCompatibility').mockImplementation(async () => {
      await manager.createClient();
      lateRequest = delayed.then(() => manager.createClient()).catch(error => error);
      entered(); await hold;
    });
    try {
      const validation = manager.restartForUpdateValidation();
      await started;
      await expect(manager.createClient()).rejects.toThrow('正在切换版本');
      await expect(manager.requestProfileDesktopApi('oxlyc', { path: '/api/status' })).rejects.toThrow('正在切换版本');
      await expect(manager.requestProfileDesktopRpc('oxlyc', 'session.submit', {})).rejects.toThrow('正在切换版本');
      await expect(manager.requestHomeDesktopRpc(path.join(root, 'project'), 'oxlyc', 'session.submit', {})).rejects.toThrow('正在切换版本');
      await expect(manager.restart()).rejects.toThrow('正在切换版本');
      release(); await validation;
      runDeferred(); expect(await lateRequest).toBeInstanceOf(Error);
      await expect(manager.createClient()).rejects.toThrow('正在切换版本');
      manager.resumeStartup();
      // Internal validation does not replace the external account/startup gate.
      await expect(manager.createClient()).rejects.toThrow('production startup gate reached');
    } finally { release(); runDeferred(); verify.mockRestore(); await manager.suspendForUpdate(); rmSync(root, { recursive: true, force: true }); }
  });

  it('blocks a new run from an already-issued client while an update is gated', async () => {
    const manager = new HermesRuntimeManager({ env: { API_SERVER_KEY: 'isolated-test-key' } });
    const transport = vi.fn(async () => new Response('{}'));
    vi.stubGlobal('fetch', transport);
    try {
      const client = await manager.createClient();
      await manager.prepareForUpdate();
      await expect(client.startRun({ input: 'test', sessionId: 'test', sessionKey: 'test' })).rejects.toThrow('正在切换版本');
      expect(transport).not.toHaveBeenCalled();
    } finally { manager.cancelUpdatePreparation(); await manager.suspendForUpdate(); vi.unstubAllGlobals(); }
  });

  it('does not report a pending readiness hook as a live process and re-arms without spawning', async () => {
    const root = mkdtempSync(path.join(os.tmpdir(), 'dopi-portable-lifecycle-'));
    let ready!: () => void;
    const prerequisites = new Promise<void>(resolve => { ready = resolve; });
    const children: Array<FakeChild & { stopTree: ReturnType<typeof vi.fn> }> = [];
    const launchChild = vi.fn(() => {
      const child = Object.assign(new FakeChild(), { stopTree: vi.fn(async () => undefined) });
      children.push(child); return child;
    });
    const manager = new HermesRuntimeManager({ beforeStart: () => prerequisites,
      env: { OXLYC_HERMES_EXECUTABLE: '/test/hermes', HERMES_HOME: root }, homeDir: root,
      exists: () => true, allocatePort: async () => 49152, launchChild,
      clientFactory: () => ({ probe: async () => readyProbe }) as unknown as HermesClient });
    try {
      const pending = manager.start();
      await Promise.resolve();
      expect(manager.hasRunningProcesses()).toBe(false);
      expect(launchChild).not.toHaveBeenCalled();
      ready(); await pending;
      expect(manager.hasRunningProcesses()).toBe(true);
      await manager.suspendForUpdate();
      expect(manager.hasRunningProcesses()).toBe(false);
      manager.resumeStartup();
      expect(launchChild).toHaveBeenCalledTimes(1);
      expect(manager.hasRunningProcesses()).toBe(false);
      await manager.start();
      expect(launchChild).toHaveBeenCalledTimes(2);
      expect(manager.hasRunningProcesses()).toBe(true);
      children[1].emit('exit', 0);
      expect(manager.hasRunningProcesses()).toBe(false);
    } finally { ready(); await manager.suspendForUpdate(); rmSync(root, { recursive: true, force: true }); }
  });

  it('tracks only actual desktop children and retains a live child when a stop fails', async () => {
    const root = mkdtempSync(path.join(os.tmpdir(), 'dopi-portable-desktop-lifecycle-'));
    let ready!: () => void;
    const prerequisites = new Promise<void>(resolve => { ready = resolve; });
    const stopTree = vi.fn(async (): Promise<void> => { throw new Error('stop failed'); });
    const child = Object.assign(new FakeChild(), { stopTree });
    const launchChild = vi.fn(() => child);
    const manager = new HermesRuntimeManager({ beforeStart: () => prerequisites,
      env: { OXLYC_HERMES_EXECUTABLE: '/test/hermes', HERMES_HOME: root }, homeDir: root,
      exists: () => true, allocatePort: async () => 49152, launchChild });
    vi.stubGlobal('fetch', vi.fn(async () => new Response(JSON.stringify({ ready: true }))));
    try {
      const pending = manager.requestProfileDesktopApi('oxlyc', { path: '/api/status' });
      await Promise.resolve();
      expect(manager.hasRunningProcesses()).toBe(false);
      ready(); await pending;
      expect(manager.hasRunningProcesses()).toBe(true);
      await expect(manager.suspendForUpdate()).rejects.toThrow('stop failed');
      expect(manager.hasRunningProcesses()).toBe(true);
      child.emit('exit', 0);
      expect(manager.hasRunningProcesses()).toBe(false);
    } finally { ready(); stopTree.mockResolvedValue(undefined); await manager.suspendForUpdate(); vi.unstubAllGlobals(); rmSync(root, { recursive: true, force: true }); }
  });
});

describe('startup traceback propagation', () => {
  it.each(['gateway', 'desktop'] as const)('retains %s multi-chunk traceback and exit code without exposing tokens', async mode => {
    const root = mkdtempSync(path.join(os.tmpdir(), 'hermes-startup-error-'));
    const secret = 'test-provider-bare-token-keep-private';
    const child = Object.assign(new FakeChild(), { stdout: new PassThrough(), stderr: new PassThrough(), stopTree: vi.fn(async () => {}) });
    const manager = new HermesRuntimeManager({
      env: { HERMES_HOME: root, OXLYC_HERMES_EXECUTABLE: '/test/hermes', MODEL_API_KEY: secret },
      exists: candidate => candidate === '/test/hermes', allocatePort: async () => 49152, startupTimeoutMs: 1500,
      launchChild: () => {
        queueMicrotask(() => {
          child.stdout.write('Runtime module discovery\n');
          child.stderr.write('Traceback (most recent call last):\n  File "官方服务.py", line 42\n');
          child.stderr.write("ModuleNotFoundError: No module named 'missing_dependency'\n");
          child.stderr.write(secret.slice(0, 12)); child.stderr.write(secret.slice(12) + '\n');
          child.emit('exit', 7, null);
        });
        return child;
      },
      clientFactory: () => ({ probe: vi.fn(async () => { throw new Error('not listening yet'); }) }) as unknown as HermesClient,
    });
    vi.stubGlobal('fetch', vi.fn(async () => { throw new Error('not listening yet'); }));
    try {
      let failure: unknown;
      try { if (mode === 'gateway') await manager.start(); else await manager.requestProfileDesktopApi('oxlyc', { path: '/api/status' }); }
      catch (error) { failure = error; }
      expect(failure).toBeInstanceOf(Error);
      const error = failure as Error & { diagnostics:{ exitCode:number; stdout:{text:string}; stderr:{text:string} }; details:string };
      expect(error.diagnostics.exitCode).toBe(7);
      expect(error.diagnostics.stderr.text).toContain('File "官方服务.py", line 42');
      expect(error.diagnostics.stderr.text).toContain('missing_dependency');
      expect(error.diagnostics.stdout.text).toContain('Runtime module discovery');
      expect(error.details).toContain('code 7');
      expect(JSON.stringify(error)).not.toContain(secret);
      expect(child.stdout.listenerCount('data')).toBe(0);
      expect(child.stderr.listenerCount('data')).toBe(0);
    } finally { await manager.suspendForUpdate(); vi.unstubAllGlobals(); rmSync(root, {recursive:true,force:true}); }
  });
});
describe('Hermes startup diagnostics', () => {
  it('preserves split UTF-8 traceback and redacts split bare credentials before attaching', () => {
    const child = { stdout: new PassThrough(), stderr: new PassThrough() };
    const secret = 'bare-api-key-must-never-escape';
    const details = new HermesStartupDiagnostics(child, { PROVIDER_API_KEY: secret }, 'gateway');
    const data = Buffer.from(`Traceback (most recent call last):\n  中文文件.py:42\nValueError: ${secret}\n`);
    child.stderr.write(data.subarray(0, 44)); child.stderr.write(data.subarray(44, 64)); child.stderr.write(data.subarray(64));
    child.stdout.write('Loading official runtime\n');
    details.exit(7, null);
    const original = new Error(`Startup failed with ${secret}`);
    const error = details.attach(new Error(original.message), original) as Error & { diagnostics: { stderr: {text:string}; stdout:{text:string}; exitCode:number } };
    expect(error.diagnostics.stderr.text).toContain('中文文件.py:42');
    expect(error.diagnostics.stderr.text).toContain('Traceback (most recent call last)');
    expect(error.diagnostics.stderr.text).toContain('[REDACTED]');
    expect(error.diagnostics.stdout.text).toContain('Loading official runtime');
    expect(error.diagnostics.exitCode).toBe(7);
    expect(JSON.stringify(error)).not.toContain(secret);
    expect(error.stack).not.toContain(secret);
    expect(child.stderr.listenerCount('data')).toBe(0);
  });
  it('bounds retained logs, marks missing middle explicitly and stops collection after readiness', () => {
    const child = { stdout: new PassThrough(), stderr: new PassThrough() };
    const details = new HermesStartupDiagnostics(child, {}, 'desktop');
    child.stderr.write('FIRST\n' + 'x'.repeat(200_000) + '\nLAST');
    details.stop();
    child.stderr.write('model response after startup must not be collected');
    const error = details.attach(new Error('failed'), new Error('failed')) as Error & {diagnostics:{stderr:{text:string;truncated:boolean;omittedCharacters:number}}};
    expect(error.diagnostics.stderr.text).toContain('FIRST');
    expect(error.diagnostics.stderr.text).toContain('LAST');
    expect(error.diagnostics.stderr.text).toContain('Startup output truncated:');
    expect(error.diagnostics.stderr.truncated).toBe(true);
    expect(error.diagnostics.stderr.omittedCharacters).toBeGreaterThan(100_000);
    expect(error.diagnostics.stderr.text.length).toBeLessThan(66_000);
    expect(error.diagnostics.stderr.text).not.toContain('model response');
  });
});
it.each(['gateway', 'desktop'] as const)('stops %s startup diagnostics immediately after readiness while keeping pipes drained', async mode => {
  const root = mkdtempSync(path.join(os.tmpdir(), 'hermes-startup-ready-'));
  const child = Object.assign(new FakeChild(), { stdout: new PassThrough(), stderr: new PassThrough(), stopTree: vi.fn(async () => {}) });
  const manager = new HermesRuntimeManager({
    env: { HERMES_HOME: root, OXLYC_HERMES_EXECUTABLE: '/test/hermes' },
    exists: candidate => candidate === '/test/hermes', allocatePort: async () => 49152,
    launchChild: () => child,
    clientFactory: () => ({ probe: vi.fn(async () => readyProbe) }) as unknown as HermesClient,
  });
  vi.stubGlobal('fetch', vi.fn(async () => new Response('{}', {status:200,headers:{'Content-Type':'application/json'}})));
  try {
    if(mode==='gateway') await manager.start(); else await manager.requestProfileDesktopApi('oxlyc',{path:'/api/status'});
    expect(child.stdout.listenerCount('data')).toBe(0);
    expect(child.stderr.listenerCount('data')).toBe(0);
    expect(child.stdout.readableFlowing).toBe(true);
    expect(child.stderr.readableFlowing).toBe(true);
  } finally { await manager.suspendForUpdate(); vi.unstubAllGlobals(); rmSync(root,{recursive:true,force:true}); }
});

it('synchronous suspension blocks a pending startup await and resumes only after that call has settled', async () => {
  const root = mkdtempSync(path.join(os.tmpdir(), 'hermes-logout-start-'));
  let release!: () => void;
  const gate = new Promise<void>(resolve => { release = resolve; });
  const beforeStart = vi.fn().mockImplementationOnce(() => gate).mockResolvedValue(undefined);
  const child = Object.assign(new FakeChild(), { stopTree: vi.fn(async () => {}) });
  const launch = vi.fn(() => child);
  const manager = new HermesRuntimeManager({ beforeStart,
    env: { HERMES_HOME: root, OXLYC_HERMES_EXECUTABLE: '/test/hermes' },
    exists: candidate => candidate === '/test/hermes', allocatePort: async () => 49152,
    launchChild: launch, clientFactory: () => ({ probe: vi.fn(async () => readyProbe) }) as unknown as HermesClient,
  });
  try {
    const old = manager.start().then(() => undefined, error => error);
    await vi.waitFor(() => expect(beforeStart).toHaveBeenCalledOnce());
    const cleanup = manager.suspendForUpdate();
    release();
    expect(await old).toMatchObject({ message: 'Hermes runtime is shutting down' });
    await cleanup; expect(launch).not.toHaveBeenCalled();
    manager.resumeStartup(); await manager.start(); expect(launch).toHaveBeenCalledOnce();
  } finally { await manager.suspendForUpdate(); rmSync(root, { recursive: true, force: true }); }
});
