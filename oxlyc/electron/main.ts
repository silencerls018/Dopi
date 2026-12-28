import { startEnabledNativeTextBridges, stopNativeTextBridges } from './ai/nativeTextBridgeLifecycle';
import { registerBotWebappPane } from './bots/botWebappPane';
import { BotCatalogOverlay } from './bots/botCatalogOverlay';
import { app, BrowserWindow, ipcMain, powerMonitor, protocol, screen, session } from "electron";
import path from "node:path";
import fs from "node:fs/promises";
import { setTimeout as delay } from "node:timers/promises";
import { createActiveProjectInitialization } from "./activeProjectInitialization";
import { createDesktopServiceStartup, waitForStartupStep } from './desktopServiceStartup';
import { listenForProjectArchives } from './window/projectArchiveLaunch';
import { setDesktopStartupReadiness } from './desktopStartupReadiness';
import { contentSecurityPolicyForUrl } from "./contentSecurityPolicy";
import { registerSyncIpc } from "./syncIpc";
import { projectDirById } from "./projects/repository";
import { createProjectWorkspaceIpc } from "./workspace/projectWorkspaceIpc";
import { registerAssetsIpc } from "./assets/assetsIpc";
import { importRemoteAsset, listProjectAssetsAsync } from "./assets/projectAssetStore";
import { registerDramaLibraryIpc } from "./dramaAssets/libraryIpc";
import { registerSceneBlockingIpc } from "./sceneBlocking/ipc";
import { registerBlockingBatchIpc } from "./sceneBlocking/batch";
import { registerBlockingGenerationIpc } from "./sceneBlocking/generationIpc";
import { getWritingDirectory } from "./dramaAssets/writingDirectory";
import { ensureBuiltinModelSeeds, initializeCatalogKeys } from "./catalog/catalogStore";
import { registerCatalogIpc } from "./catalog/registerCatalogIpc";
import { registerGenerationTaskIpc } from "./tasks/generationTaskIpc";
import { registerNotificationIpc } from "./notificationIpc";
import { logCrash } from "./crashLog";
import { observeMainLoopDelays } from "./window/mainWindowDiagnostics";
import { installMainProcessLifecycle } from "./mainProcessLifecycle";
import { registerHermesAgentChatIpc } from "./ai/hermes/agentChatIpc";
import { registerMediaPlatformIpc } from "./catalog/mediaPlatformIpc";
import { initializeUpdreamIdentity } from './catalog/updreamProcess';
import { connectCodexLogin } from './roles/codexLogin';
import { registerHermesRuntimeIpc } from "./ai/hermes/runtimeIpc";
import { initializePortableHermesRuntime, ensurePortableHermesPrepared,
  closePortableHermesRuntime, portableHermesEnabled, portableHermesStatus, setPortableHermesSource, preparePortableHermesRuntime,
  checkPortableHermesUpdate, installPortableHermesUpdate, warmExistingPortableHermes, portableHermesPrepared } from './ai/hermes/portableRuntimeHost';
import { hermesRuntimeManager } from "./ai/hermes/runtimeManager";
import {
  ensureRoleProfile as ensureRoleProfileSync,
  ensureAllRoleProfiles,
  syncGeneralApiRuntimeToMainProfile,
  syncApiRuntimeToProfile,
  syncCrewApiRuntimes,
} from "./ai/hermes/roleProfileSync";
import { stopQoderAgentBackendOnQuit } from "./ai/qoderAgent/service";
import { registerQoderAgentIpc } from "./ai/qoderAgent/ipc";
import { registerWorkBuddyAgentIpc } from "./ai/workbuddyAgent/ipc";
import { stopWorkBuddyAgentBackendOnQuit } from "./ai/workbuddyAgent/service";
import { registerCodexAgentIpc } from './ai/codexAgent/ipc';
import { registerNativeCanvasIpc } from './ai/nativeCanvas/ipc';
import { stopNativeCanvasWork } from './ai/nativeCanvas/activity';
import { stopCodexAgentBackendOnQuit } from './ai/codexAgent/service';
import { registerAntigravityAgentIpc } from './ai/antigravityAgent/ipc';
import { registerDoubaoAgentIpc } from './ai/doubaoAgent/ipc';
import { stopDoubaoAgentBackendOnQuit } from './ai/doubaoAgent/service';
import { registerNativeMediaIpc } from './ai/nativeMedia/service';
import { stopAntigravityAgentBackendOnQuit } from './ai/antigravityAgent/service';
import { listProjectRoleProfiles } from "./roles/roleProfileStore";
import { provisionStartupCrewProfiles } from "./roles/filmCrewProvision";
import { registerTextStreamIpc } from "./ai/textStreamIpc";
import { registerCreationAgentIpc } from "./ai/creationAgent/ipc";
import { registerConversationsIpc } from "./conversations/conversationsIpc";
import { setEventLogSecretsProvider } from "./events/eventLogRepository";
import { registerEventsIpc } from "./events/eventsIpc";
import { registerMemoryIpc } from "./memory/memoryIpc";
import { registerPromptLibraryIpc } from "./promptLibrary/promptLibraryIpc";
import { applyProxyAtBoot, registerProxyIpc } from "./proxyIpc";
import { catalogSecretsProvider } from "./events/secretsProvider";
import { registerOnboardingIpc } from "./ai/onboarding/onboardingIpc";
import { registerProviderAdapterIpc } from "./providerAdapter/ipc";
import { registerUpdaterIpc } from "./update/autoUpdater";
import { registerCapabilityIpc } from "./capabilityCore/capabilityIpc";
import { registerLocalProtocol, handleOxlycLocalRequest, setHermesRendererOrigin } from "./protocol/localProtocol";
import { createHermesRenderer } from './protocol/hermesRendererServer';
import { registerMediaToolsIpc } from "./media/mediaToolsIpc";
import {
  createWindow,
  getRendererUrl,
  isDesktopDev,
  isMainWindowRecreationInProgress,
  recreateMainWindowFromSender,
} from "./window/mainWindowLifecycle";
import { registerI18nIpc, setDesktopLocale } from "./i18n";
import { registerSettingsIpc } from "./settings/registerSettingsIpc";
import { readGraphicsSettings } from "./settings/graphicsSettings";
import { initializeInterfaceScale } from "./window/interfaceScale";
import { registerProductionRunIpc } from "./productionRun/productionRunIpc";
import { registerRoleProfileIpc } from "./roles/roleProfileIpc";
import { registerAgentWorkStatusIpc } from "./kanban/agentWorkStatusIpc";
import { stopAllProjectWorkersOnExit } from "./kanban/projectBoard";
import { registerUserCrewRevisionIpc } from "./kanban/userCrewRevisionIpc";
import { registerCrewFileChoiceIpc } from './kanban/crewFileChoice';
import { registerScriptImportIpc } from "./files/scriptImportIpc";
import { registerComfyuiIpc } from "./comfyuiIpc";
import { registerSimpaiIpc, stopSimpaiOnExit } from "./simpai/simpaiIpc";
import { registerCustomCallIpc } from "./catalog/customCallIpc";
import { listSkillsForRenderer } from "./skills/skillIpc";
import { deleteUserSkill, exportSkillPackageByName, importSkillPackageToUserDir } from "./skills/skillPackage";
import { createBotProfileStartup, registerBotIpc } from "./bots/botIpc";
import { ensureBotProfile } from "./bots/botProfileStore";
import { initializeMusicKeys } from "./music/musicSettings";
import { initializeLibtvMcpKeys } from "./catalog/libtvMcpStore";
import { registerMusicIpc } from "./music/musicHost";
installMainProcessLifecycle(app);
const configuredUserDataDir = String(process.env.OXLYC_ELECTRON_USER_DATA_DIR || "").trim();
if (configuredUserDataDir) {
  // dev-electron.mjs 按 renderer 端口隔离 profile，避免复用旧 Vite chunk/code cache。
  app.setPath("userData", configuredUserDataDir);
}
if (process.env.OXLYC_INPUT_DIAGNOSTICS === "1") {
  const logPath = path.join(app.getPath("userData"), "ipc-stalls.jsonl");
  const record = (kind: string, channel: string, startedAt: number, elapsedMs: number) => {
    if (elapsedMs < 50) return;
    void fs.appendFile(logPath, `${JSON.stringify({ at: Date.now(), kind, channel, startedAt, elapsedMs })}\n`).catch(() => undefined);
  };
  const originalHandle = ipcMain.handle.bind(ipcMain);
  ipcMain.handle = ((channel, listener) => originalHandle(channel, (event, ...args) => {
    const startedAt = Date.now();
    const start = performance.now();
    try { return listener(event, ...args); }
    finally { record("handle", channel, startedAt, performance.now() - start); }
  })) as typeof ipcMain.handle;
  const originalEmit = ipcMain.emit.bind(ipcMain);
  ipcMain.emit = ((channel, ...args) => {
    const startedAt = Date.now();
    const start = performance.now();
    try { return originalEmit(channel, ...args); }
    finally { record("on", String(channel), startedAt, performance.now() - start); }
  }) as typeof ipcMain.emit;
}
// Apply before ready: off uses the same GPU-disabled path as the successful A/B test.
// With acceleration on, prefer the discrete GPU unless startup flags explicitly choose otherwise.
if (!readGraphicsSettings().hardwareAccelerationEnabled) {
  app.commandLine.removeSwitch("force_high_performance_gpu");
  app.commandLine.removeSwitch("force_low_power_gpu");
  app.commandLine.appendSwitch("disable-gpu");
  app.commandLine.appendSwitch("disable-software-rasterizer");
  app.disableHardwareAcceleration();
} else if (
  !app.commandLine.hasSwitch("disable-gpu") &&
  !app.commandLine.hasSwitch("force_low_power_gpu") &&
  !app.commandLine.hasSwitch("force_high_performance_gpu") &&
  process.env.OXLYC_DISABLE_HARDWARE_ACCELERATION !== "1"
) {
  app.commandLine.appendSwitch("force_high_performance_gpu");
}
// 开发态进程名是通用 electron.exe。显式绑定与打包配置一致的 AppUserModelID，
// 避免 Windows 任务栏把窗口归到 Electron、使用空白图标或在重启后丢失固定项关联。
if (process.platform === "win32") {
  app.setAppUserModelId(process.env.OXLYC_CANVAS_EDITION === '1' ? "com.oxlyc.canvas" : "com.oxlyc.app");
}
// 单实例锁（能力核前提，docs/archive/plan/2026-06-20）：保证同一 user-data 只有一个 app 实例 = 工程文件的
// 唯一写者，外部 CLI/MCP 才能安全地「app 开着走 RPC、关着走 headless」。隔离实例（eval/promo 用独立
// --user-data-dir）拿到的是各自的锁，不受影响。拿不到锁 = 已有实例在跑 → 让出（聚焦老窗后退出）。
// MCP stdio 模式：Claude Code / Codex 用 oxlyc 自身二进制 + env OXLYC_MCP_STDIO=1 把它拉起当 MCP server
//（见 docs/archive/plan/2026-06-24-packaged-mcp-stdio-server.md）。此模式**绝不抢单实例锁**——否则 GUI 在跑时
// 它会被判第二实例而自杀；也不开窗、不起 IPC，只跑进程内 stdio JSON-RPC（下方 GUI whenReady 由
// hasSingleInstanceLock=false 自动跳过）。
const isMcpStdio = process.env.OXLYC_MCP_STDIO === "1";
const allowE2eMultiInstance = process.env.OXLYC_E2E_ALLOW_MULTI_INSTANCE === "1";
const hasSingleInstanceLock = isMcpStdio ? false : allowE2eMultiInstance ? true : app.requestSingleInstanceLock();
if (hasSingleInstanceLock) initializeInterfaceScale();
const releaseArchiveOpens = hasSingleInstanceLock ? listenForProjectArchives() : undefined;
if (!isMcpStdio && !allowE2eMultiInstance) {
  if (!hasSingleInstanceLock) {
    app.quit();
  } else {
    app.on("second-instance", () => {
      const [existing] = BrowserWindow.getAllWindows();
      if (existing) {
        if (existing.isMinimized()) existing.restore();
        existing.focus();
      }
    });
  }
}
if (isMcpStdio) {
  void app
    .whenReady()
    .then(async () => {
      const { startMcpStdioServer } = await import("./capabilityCore/mcpStdioServer");
      await startMcpStdioServer();
    })
    .catch((error) => {
      process.stderr.write(`[oxlyc:mcp-stdio] 启动失败: ${error instanceof Error ? error.message : String(error)}\n`);
      app.exit(1);
    });
}

protocol.registerSchemesAsPrivileged([
  {
    scheme: "hermes-media",
    privileges: { standard: true, secure: true, supportFetchAPI: true, stream: true, corsEnabled: true },
  },
  {
    scheme: "oxlyc-local",
    privileges: {
      standard: true,
      secure: true,
      supportFetchAPI: true,
      stream: true,
      corsEnabled: true,
    },
  },
]);

const devRemoteDebuggingPort = process.env.OXLYC_DESKTOP_REMOTE_DEBUGGING_PORT;
const lowMemoryMode = process.env.OXLYC_LOW_MEMORY_MODE === "1";
const capabilityCoreDisabled =
  process.env.OXLYC_DISABLE_CAPABILITY_CORE === "1" ||
  (lowMemoryMode && process.env.OXLYC_KEEP_CAPABILITY_CORE !== "1");
let capabilityCoreModule: typeof import("./capabilityCore/appIntegration") | null = null;
let activeCapabilityProjectId = "";
let closeBotWebappPanes: (() => void) | undefined;
let openingProjectBot: Promise<void> | undefined;
const startupAbort = new AbortController();
const botProfiles = createBotProfileStartup(startupAbort.signal);
let lastCapabilityProjectId = "";
let capabilityPortCache: number | null = null;

function loadRuntimeModule(): Promise<typeof import("./runtime")> {
  // The module loader caches successful loads. Do not keep a transient failure forever.
  return import("./runtime");
}

const initializeActiveProjectRoles = createActiveProjectInitialization(async (projectId) => {
  if (!portableHermesPrepared()) return false;
  let succeeded: boolean;
  // Migrations are shared by all projects. The per-project sync also configures A2A.
  const current = () => !startupAbort.signal.aborted && projectId === activeCapabilityProjectId;
  try {
    succeeded = await provisionStartupCrew();
  } catch {
    succeeded = false;
  }
  if (!current()) return false;
  try {
    await ensureAllRoleProfiles(projectId, { continueOpening: current });
  } catch {
    return false;
  }
  return succeeded && current();
});

function setActiveCapabilityProject(projectId: string): void {
  activeCapabilityProjectId = String(projectId || "").trim();
  if (activeCapabilityProjectId) lastCapabilityProjectId = activeCapabilityProjectId;
  if (capabilityCoreModule) capabilityCoreModule.setOpenProjectId(activeCapabilityProjectId);
  void import("./tasks/activeProjectFallback").then((m) => m.rememberActiveProjectForTasks(activeCapabilityProjectId));
  // Opening a canvas must not accelerate background services. onReady reads the latest ID.
  if (desktopServices.isReady()) void initializeActiveProjectRoles(activeCapabilityProjectId);
}

function getActiveCapabilityPort(): number | null {
  return capabilityPortCache;
}

async function startDesktopCapabilityCore(): Promise<void> {
  const core = await import("./capabilityCore/appIntegration");
  if (startupAbort.signal.aborted) return;
  capabilityCoreModule = core;
  core.setOpenProjectId(activeCapabilityProjectId);
  await core.startCapabilityCore(
    async (payload) => {
      const { runTask } = await loadRuntimeModule();
      return runTask(payload);
    },
    async (payload) => {
      const { fetchTaskResult } = await loadRuntimeModule();
      const { queryCanvasImageSubmission } = await import('./tasks/canvasImageSubmissions');
      return queryCanvasImageSubmission(payload, fetchTaskResult);
    },
  );
  capabilityPortCache = core.getCapabilityPort();
}

function stopDesktopCapabilityCore(): void {
  capabilityCoreModule?.stopCapabilityCore();
  capabilityPortCache = null;
}

function onceRuntimePrepared(task: () => unknown) {
  let complete = false;
  return () => {
    if (complete || !portableHermesPrepared()) return;
    task();
    complete = true;
  };
}
let crewProvision: Promise<boolean> | undefined;
function provisionStartupCrew(): Promise<boolean> {
  if (!portableHermesPrepared()) return Promise.resolve(false);
  if (!crewProvision) {
    const task = provisionStartupCrewProfiles(startupAbort.signal);
    crewProvision = task;
    const retry = () => { if (crewProvision === task) crewProvision = undefined; };
    void task.then(complete => { if (!complete) retry(); }, retry);
  }
  return crewProvision;
}
const syncStartupModel = onceRuntimePrepared(() => syncGeneralApiRuntimeToMainProfile());

function notifyStartupServicesReady(): void {
  for (const window of BrowserWindow.getAllWindows()) {
    if (!window.isDestroyed() && !window.webContents.isDestroyed()) window.webContents.send('oxlyc:startup:services-ready');
  }
}

const desktopServices = createDesktopServiceStartup({
  stages: [
    [{ name: 'bot-profiles', start: botProfiles.ensureReady }],
    [{ name: 'crew-profiles', start: provisionStartupCrew }],
    [{ name: 'native-text-compatibility', start: async () => {
      const warnings = await startEnabledNativeTextBridges();
      if (warnings.length) console.warn('[oxlyc:compatibility]', warnings.join('；'));
    }, stop: () => { void stopNativeTextBridges().catch(error => console.warn('[oxlyc:compatibility] 关闭失败', error)); } }],
    [{ name: 'model-profile', start: syncStartupModel }],
    [{ name: 'capability-core', start: () => capabilityCoreDisabled ? undefined : startDesktopCapabilityCore(), stop: stopDesktopCapabilityCore }],
  ],
  onError: (name, error) => console.error(`[oxlyc:startup] ${name} 后台初始化失败（画布可继续使用）:`, error),
  onTiming: process.env.OXLYC_STARTUP_DIAGNOSTICS === '1'
    ? (name, elapsed) => console.log(`[oxlyc:startup] ${name}: ${Math.round(elapsed)} ms`) : undefined,
  onReady: () => {
    void initializeActiveProjectRoles(activeCapabilityProjectId);
    notifyStartupServicesReady();
    // MCP registration and explicitly enabled compatibility endpoints precede Hermes consumers.
    // Native accounts and canvas services never wait for an optional download.
    // Even if a user starts downloading during boot, this work is detached.
    void warmExistingPortableHermes().then(async () => {
      if (!portableHermesPrepared()) return;
      await provisionStartupCrew();
      syncStartupModel();
      await initializeActiveProjectRoles(activeCapabilityProjectId);
      // Interactive consumers can always start the main gateway on demand. Give a
      // project being opened at launch first use of the Python runtime and disk.
      const options = { signal: startupAbort.signal, ref: false };
      await delay(5000, undefined, options);
      if (openingProjectBot) await waitForStartupStep(openingProjectBot, 60_000, startupAbort.signal);
      startupAbort.signal.throwIfAborted();
      return hermesRuntimeManager.start();
    }).catch(error => { if (!startupAbort.signal.aborted) console.error('[oxlyc:startup] Agent:', error); });
  },
});
setDesktopStartupReadiness(desktopServices.ensureReady, botProfiles.ensureReady);

if (devRemoteDebuggingPort) {
  app.commandLine.appendSwitch("remote-debugging-port", devRemoteDebuggingPort);
}
if (
  (lowMemoryMode && process.env.OXLYC_KEEP_HARDWARE_ACCELERATION !== "1") ||
  process.env.OXLYC_DISABLE_HARDWARE_ACCELERATION === "1"
) {
  app.disableHardwareAcceleration();
}
if (lowMemoryMode) {
  app.commandLine.appendSwitch("disable-features", "AudioServiceOutOfProcess");
}
if ((lowMemoryMode && process.env.OXLYC_KEEP_GPU_PROCESS !== "1") || process.env.OXLYC_IN_PROCESS_GPU === "1") {
  app.commandLine.appendSwitch("in-process-gpu");
}
// Opt-in low-memory mode for constrained machines. V8 --jitless removes the
// large executable-code reservation that dominates the studio renderer on
// Windows, but it also disables WebAssembly-backed features such as local
// background removal. Keep the default on the full-capability path.
if (lowMemoryMode || process.env.OXLYC_DISABLE_V8_JIT === "1") {
  app.commandLine.appendSwitch("js-flags", "--jitless");
} else if (process.env.OXLYC_V8_FLAGS) {
  app.commandLine.appendSwitch("js-flags", process.env.OXLYC_V8_FLAGS);
}

/** 前端更新通用模型配置后，立即刷新当前项目所有角色 Profile 的 API runtime。 */
async function syncActiveRoleApiProfiles(): Promise<void> {
  if (!portableHermesPrepared()) return;
  const projectId = activeCapabilityProjectId || lastCapabilityProjectId;
  // The main profile is also an LLM consumer (gateway wake, decision/judge
  // helpers), so update it even when no project is currently open.
  syncGeneralApiRuntimeToMainProfile();
  if (!projectId) {
    scheduleHermesApiRuntimeReload();
    return;
  }
  try {
    await ensureAllRoleProfiles(projectId);
  } catch {
    // 配置保存成功优先；项目切换时还会再次补同步。
  }
  scheduleHermesApiRuntimeReload();
}

let botCatalog: BotCatalogOverlay | undefined;
let hermesApiRuntimeReloadTimer: NodeJS.Timeout | undefined;
function scheduleHermesApiRuntimeReload(): void {
  if (startupAbort.signal.aborted || !portableHermesPrepared()) return;
  if (hermesApiRuntimeReloadTimer) clearTimeout(hermesApiRuntimeReloadTimer);
  // A single frontend save may upsert vendor, key and model in succession.
  // Debounce those writes into one sidecar restart so the new profile .env is
  // loaded immediately without restart storms.
  hermesApiRuntimeReloadTimer = setTimeout(() => {
    hermesApiRuntimeReloadTimer = undefined;
    // Project BOTs re-read their managed catalog without losing live sessions.
    void hermesRuntimeManager.restart({ keepProjectBots: true }).catch(() => undefined);
  }, 300);
}

async function registerIpc(): Promise<void> {
  registerDramaLibraryIpc();
  registerSceneBlockingIpc();
  registerBlockingBatchIpc();
  registerBlockingGenerationIpc();
  const projectIpc = createProjectWorkspaceIpc();
  registerI18nIpc();
  // 渲染层崩溃（RootErrorBoundary）也落到同一崩溃日志（P0-8）。
  ipcMain.on("oxlyc:log:renderer-crash", (_event, message: unknown) => logCrash("renderer", String(message)));
  // 窗口控制（Windows 自绘标题栏）：只注册一次，作用于发起请求的那个窗口（fromWebContents），
  // 而非闭包捕获某个窗口实例——后者会在第二次 createWindow（重开库/activate）时重复注册 handle 抛错、崩窗。
  ipcMain.handle("oxlyc:window:minimize", (event) => BrowserWindow.fromWebContents(event.sender)?.minimize());
  ipcMain.on("oxlyc:window:set-color-scheme", (event, scheme: unknown) => {
    if (scheme !== "light" && scheme !== "dark") return;
    const win = BrowserWindow.fromWebContents(event.sender);
    if (!win || win.isDestroyed() || win.getBackgroundColor() === "#00000000") return;
    // sRGB equivalents of --oxlyc-bg in tailwind.config.ts. Native window colors do not accept OKLCH.
    win.setBackgroundColor(scheme === "dark" ? "#13110f" : "#fbfaf8");
  });
  ipcMain.handle("oxlyc:window:maximize", (event) => {
    const win = BrowserWindow.fromWebContents(event.sender);
    if (!win) return;
    if (win.isMaximized()) win.unmaximize();
    else win.maximize();
  });
  ipcMain.handle("oxlyc:window:set-fullscreen", (event, fullscreen: unknown) => {
    const win = BrowserWindow.fromWebContents(event.sender);
    if (!win || typeof fullscreen !== "boolean") return false;
    win.setFullScreen(fullscreen);
    return win.isFullScreen();
  });
  ipcMain.handle("oxlyc:window:get-fullscreen", (event) =>
    BrowserWindow.fromWebContents(event.sender)?.isFullScreen() ?? false,
  );
  ipcMain.handle("oxlyc:window:close", (event) => BrowserWindow.fromWebContents(event.sender)?.close());
  projectIpc.registerProjects();
  ipcMain.on("oxlyc:app:reopen-library-window", (event) => {
    recreateMainWindowFromSender(event.sender, { preserveRoute: false, reason: "reopen library window" });
  });
  ipcMain.on("oxlyc:app:hard-reload-window", (event) => {
    recreateMainWindowFromSender(event.sender, { preserveRoute: true, reason: "hard reload window" });
  });
  registerCatalogIpc(syncActiveRoleApiProfiles);
  registerComfyuiIpc(registerSyncIpc);
  registerSimpaiIpc();
  await registerMusicIpc();
  registerCustomCallIpc(registerSyncIpc);
  registerNotificationIpc();
  // Skill / Playbook 域（业务函数在 electron/skills/*，这里只接同步 IPC 管道）。
  registerSyncIpc("oxlyc:skill:list", listSkillsForRenderer);
  registerSyncIpc("oxlyc:skill:export", (dirName: unknown) =>
    exportSkillPackageByName(String(dirName || ""), Date.now()),
  );
  registerSyncIpc("oxlyc:skill:import", importSkillPackageToUserDir);
  registerSyncIpc("oxlyc:skill:delete", (dirName: unknown) => deleteUserSkill(String(dirName || "")));

  ipcMain.handle("oxlyc:model-catalog:docs:fetch", async (_event, payload) => {
    const { fetchModelCatalogDocs } = await import("./catalog/catalogCommit");
    return fetchModelCatalogDocs(payload);
  });
  registerMediaPlatformIpc();
  projectIpc.registerWorkspace();
  ipcMain.handle("oxlyc:model-catalog:mapping:test", async (_event, id, payload) => {
    const { testModelCatalogMapping } = await import("./catalog/catalogCommit");
    return testModelCatalogMapping(id, payload);
  });
  ipcMain.handle("oxlyc:assets:import-remote-url", (_event, payload) => importRemoteAsset(payload));
  ipcMain.handle("oxlyc:assets:list", (_event, payload) => listProjectAssetsAsync(payload));
  registerAssetsIpc();
  registerSettingsIpc({
    onCollaborationChanged: () => {
      if (!activeCapabilityProjectId || !portableHermesPrepared()) return;
      void ensureAllRoleProfiles(activeCapabilityProjectId).then(() => hermesRuntimeManager.restart()).catch(() => undefined);
    },
  });
  registerMediaToolsIpc();
  registerGenerationTaskIpc(loadRuntimeModule);
  registerCapabilityIpc({
    setActiveCapabilityProject,
    getActiveCapabilityPort,
    getActiveCapabilityProjectId: () => activeCapabilityProjectId,
  });
  registerHermesAgentChatIpc({
    connectCodexLogin,
    createClient: () => hermesRuntimeManager.createClient(),
    // 每个角色 = 一个 Hermes Profile（multiplex）：
    // 导演/编剧/摄影/灯光/美术以及自定义角色都走 /p/<roleId> 独立路由，
    // 角色 SOUL/skills/memory 在同步器里落到对应 Profile。
    createRoleClient: (roleId) => hermesRuntimeManager.createClientForRole(roleId),
    createBotClient: (profile) => hermesRuntimeManager.createClientForProfile(profile),
    reloadCanvasTools: (profile) => hermesRuntimeManager.reloadCanvasTools(profile),
    ensureBotProfile,
    ensureRoleProfile: async (projectId, roleId, runtime) => {
      const role = listProjectRoleProfiles(projectId).find((item) => item.id === roleId);
      if (!role) return false;
      const profile = await ensureRoleProfileSync(projectId, role, { throwOnError: true });
      if (!profile) return false;
      if (runtime) syncApiRuntimeToProfile(runtime, profile.home);
      if (roleId === 'director') await syncCrewApiRuntimes(projectId);
      return true;
    },
  });
  const projectBotTicket = async (projectId: string, signal: AbortSignal, connecting: () => void) => {
    await desktopServices.ensureReady();
    signal.throwIfAborted();
    if (projectId !== activeCapabilityProjectId || !capabilityCoreModule?.getMcpHttpPort())
      throw new Error('请在项目画布服务就绪后重新打开 BOT 模式。');
    const { prepareBotWebapp } = await import('./bots/prepareBotWebapp');
    await initializeActiveProjectRoles(projectId);
    const { home, profile, preflight } = await prepareBotWebapp(projectId, signal);
    signal.throwIfAborted();
    connecting();
    return hermesRuntimeManager.projectWebappTicket(home, profile, signal, preflight);
  };
  closeBotWebappPanes = registerBotWebappPane((projectId, signal, connecting) => {
    const ticket = projectBotTicket(projectId, signal, connecting);
    const settled = ticket.then(() => {}, () => {});
    openingProjectBot = settled;
    void settled.then(() => { if (openingProjectBot === settled) openingProjectBot = undefined; });
    return ticket;
  });
  registerHermesRuntimeIpc({
    probe: () => hermesRuntimeManager.probe(),
    openWebapp: async projectId => {
      await desktopServices.ensureReady();
      if (projectId !== activeCapabilityProjectId) throw new Error('当前项目已切换，请从目标画布重新打开 Hermes。');
      const port = capabilityCoreModule?.getMcpHttpPort();
      if (!port) throw new Error('DOPI 画布 MCP 服务尚未就绪，请稍后重试。');
      const { ensureToken } = await import('./capabilityCore/security');
      const { registerOxlycMcpInHermes } = await import('./capabilityCore/hermesMcpRegistration');
      if (!registerOxlycMcpInHermes({ url: `http://127.0.0.1:${port}/mcp`, token: ensureToken(), officialWebapp: true }))
        throw new Error('无法把画布 MCP 服务注册到 Hermes 当前配置。');
      await hermesRuntimeManager.openOfficialWebapp();
    },
  }, {
    enabled: portableHermesEnabled, status: portableHermesStatus, setSource: setPortableHermesSource, prepare: preparePortableHermesRuntime,
    checkUpdate: checkPortableHermesUpdate, installUpdate: installPortableHermesUpdate,
  });
  registerTextStreamIpc();
  registerCreationAgentIpc();
  registerConversationsIpc();
  registerEventsIpc();
  registerMemoryIpc();
  registerRoleProfileIpc();
  registerQoderAgentIpc();
  registerWorkBuddyAgentIpc();
  registerCodexAgentIpc();
  registerNativeCanvasIpc();
  registerAntigravityAgentIpc();
  registerDoubaoAgentIpc();
  registerNativeMediaIpc(notifyStartupServicesReady);
  registerBotIpc();
  registerAgentWorkStatusIpc();
  registerCrewFileChoiceIpc(ipcMain, projectDirById);
  const promptExportLedgerPath = path.join(app.getPath("userData"), "prompt-export-ledger-v1.json");
  registerUserCrewRevisionIpc(ipcMain, {
    ledgerPath: promptExportLedgerPath,
    resolveProjectRoot: projectDirById,
  });
  // Hermes owns task completion and handoffs. No app-owned assembly, acceptance,
  // automatic rework, or background publication participates in its workflow.
  registerScriptImportIpc();
  registerPromptLibraryIpc();
  registerProxyIpc();
  registerOnboardingIpc();
  registerProviderAdapterIpc();
  registerProductionRunIpc();
  registerUpdaterIpc();
  // S4-1 评测安全铁律:事件落盘前,已配置的 vendor key 精确匹配脱敏(形态兜底之外的地基)。
  setEventLogSecretsProvider(catalogSecretsProvider);
}
// COOP/COEP 开 cross-origin isolation（ONNX 的 SharedArrayBuffer 需要），但有两类桌面场景必须跳过：
// 1) Playwright/E2E：CDP target 握手会卡死（_electron.launch / connectOverCDP 都连不上）。
// 2) Windows frame:false 自绘标题栏：Electron 31/Chromium 在 COOP/COEP 下会把
//    -webkit-app-region: drag 命中测试全部返回 HTCLIENT，导致真实窗口无法拖动。
// 注：只关 isolation，CSP 仍照常注入（安全基线不降）。相关 WASM/ONNX 能力在这些场景退到非 SAB 路径。
const SKIP_CROSS_ORIGIN_ISOLATION = process.env.OXLYC_E2E === "1";
const hermesRenderer = createHermesRenderer(handleOxlycLocalRequest, setHermesRendererOrigin);
const SKIP_CROSS_ORIGIN_ISOLATION_FOR_WINDOWS_FRAMELESS = process.platform === "win32";

function installContentSecurityPolicy(targetSession: Electron.Session): void {
  const crossOriginIsolationDisabled =
    lowMemoryMode ||
    SKIP_CROSS_ORIGIN_ISOLATION ||
    SKIP_CROSS_ORIGIN_ISOLATION_FOR_WINDOWS_FRAMELESS ||
    process.env.OXLYC_DISABLE_CROSS_ORIGIN_ISOLATION === "1";
  // Only the live Hermes endpoint can be framed by the workbench on loopback.
  targetSession.webRequest.onBeforeRequest({ urls: ['http://127.0.0.1/*', 'https://127.0.0.1/*'] }, (details, callback) => {
    if (details.resourceType !== 'subFrame' || hermesRenderer.allowLoopbackFrame(details.url)) {
      callback({}); return;
    }
    // External login pages sharing the session retain their own frame policy.
    const page = details.webContents?.getURL();
    callback({ cancel: !page || !!contentSecurityPolicyForUrl(page, isDesktopDev) });
  });
  targetSession.webRequest.onHeadersReceived((details, callback) => {
    const csp = contentSecurityPolicyForUrl(details.url, isDesktopDev, hermesRenderer.frameSource, getRendererUrl());
    if (!csp) { callback({ responseHeaders: details.responseHeaders }); return; }
    const responseHeaders: Record<string, string[]> = {
      ...details.responseHeaders,
      "Content-Security-Policy": [csp],
    };
    if (!crossOriginIsolationDisabled) {
      // ONNX Runtime Web 需要 SharedArrayBuffer 才能多线程推理；SharedArrayBuffer 要求 renderer 跨源隔离。
      responseHeaders["Cross-Origin-Opener-Policy"] = ["same-origin"];
      responseHeaders["Cross-Origin-Embedder-Policy"] = ["require-corp"];
    }
    callback({
      responseHeaders,
    });
  });
}

// 非主实例（没拿到单实例锁）不启动 UI / RPC——已让出给老实例（second-instance 已聚焦它）。
// 单实例锁本身在文件顶部定义（main 与本批独立都加了同一锁，合并去重，根治全局 index 并发覆盖）。
if (hasSingleInstanceLock)
  app
    .whenReady()
    .then(async () => {
      const proxyReady = applyProxyAtBoot().catch(error => console.error('[oxlyc:desktop] proxy boot failed:', error));
      await Promise.all([initializeCatalogKeys(true), initializeMusicKeys(), initializeLibtvMcpKeys(), initializeUpdreamIdentity(true)]);
      botCatalog = new BotCatalogOverlay();
      hermesRuntimeManager.projectEnvironment = home => botCatalog?.environment(home) || {};
      initializePortableHermesRuntime(async () => {
        // A runtime repair or update can replace profile defaults. A completed
        // warmup for the prior runtime cannot stand in for this explicit refresh.
        await crewProvision?.catch(() => false);
        crewProvision = undefined;
        await provisionStartupCrew();
        syncGeneralApiRuntimeToMainProfile();
        await initializeActiveProjectRoles(activeCapabilityProjectId);
        notifyStartupServicesReady();
      });
      setDesktopLocale(app.getLocale());
      registerLocalProtocol();
      ipcMain.handle('oxlyc:hermes:renderer-url', async () => {
        await ensurePortableHermesPrepared();
        return hermesRenderer.url();
      });
      installContentSecurityPolicy(session.defaultSession);
      // 视口度量粘滞自愈：高 DPI 缩放下睡眠唤醒/显示度量变化可能让 Chromium 布局视口
      // 卡在旧尺寸（症状：画布被挤到上半屏、下半露底色）。事件到时用一次 CSS zoom
      // 抖动逼渲染层重取视口度量；页面缩放走 webContents.setZoomLevel，与此不冲突。
      const kickRendererViewport = (): void => {
        for (const win of BrowserWindow.getAllWindows()) {
          if (win.isDestroyed()) continue;
          win.webContents
            .executeJavaScript(
              `(() => { const el = document.documentElement; el.style.zoom = '1.0001';` +
                ` requestAnimationFrame(() => { el.style.zoom = ''; window.dispatchEvent(new Event('resize')); }); })()`,
            )
            .catch(() => {});
        }
      };
      screen.on("display-metrics-changed", kickRendererViewport);
      powerMonitor.on("resume", kickRendererViewport);
      // A locked OS keyring at startup can become available later.
      powerMonitor.on("unlock-screen", () => {
        void Promise.all([initializeCatalogKeys(true), initializeMusicKeys(), initializeLibtvMcpKeys(), initializeUpdreamIdentity(true)])
          .then(() => botCatalog?.refresh())
          .catch(() => console.warn("[oxlyc:desktop] 暂时无法重新加载系统凭据。"));
      });
      // 写入内置模型种子（Seedance 等主流模型档案）；幂等、存在即跳过，不覆盖用户已有记录。
      // sync 且渲染层一进库就读 catalog → 须在 createWindow 前完成。
      try {
        ensureBuiltinModelSeeds();
      } catch (error) {
        console.error("[oxlyc:desktop] ensureBuiltinModelSeeds failed:", error);
      }
      // Resolve the global route before any account probe/native process starts.
      await proxyReady;
      if (startupAbort.signal.aborted) return;
      await registerIpc();
      const mainWindow = await createWindow();
      app.once("will-quit", observeMainLoopDelays(powerMonitor));
      releaseArchiveOpens?.();
      // Let Chromium present the shell before account probes/profile I/O. Hidden
      // windows may not run rAF, so the bounded fallback also permits background use.
      await waitForStartupStep(
        mainWindow.webContents.executeJavaScript('new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(() => resolve())))').catch(() => undefined),
        1000, startupAbort.signal,
      );
      if (startupAbort.signal.aborted) return;
      if (process.env.OXLYC_STARTUP_DIAGNOSTICS === '1') console.log('[oxlyc:startup] window ready; background services released');
      desktopServices.windowReady(lowMemoryMode ? 3000 : 750);
      void import("./catalog/relayNativeWireUpgrade").then((m) => m.scheduleRelayNativeWireUpgrade()).catch(() => {});
      const background = setTimeout(
        () => {
          // Opening the picker sooner provisions its directory on demand.
          try { getWritingDirectory(); } catch (error) { console.warn('[writing-skills] Could not initialize the user directory', error); }
          // 全局截图热键：默认关，只有用户在设置里开过才会真注册（见 screenshot/screenshotHotkey.ts）。
          void import("./screenshot/screenshotHotkey")
            .then(({ applyScreenshotHotkey }) => applyScreenshotHotkey())
            .catch((error) => console.error("[oxlyc:desktop] screenshot hotkey boot failed:", error));
          // Proxy setup already completed before native account startup.
          void import("./vendor/vendorBaseFallbackBoot")
            .then((m) => m.configureVendorBaseFallbackAtBoot())
            .catch((error) => console.error("[oxlyc:desktop] vendor base fallback boot failed:", error));
        },
        lowMemoryMode ? 15000 : 3000,
      );

      startupAbort.signal.addEventListener("abort", () => clearTimeout(background), { once: true });
      app.on("activate", () => {
        if (BrowserWindow.getAllWindows().length === 0) {
          void createWindow().catch((error) => {
            console.error("[oxlyc:desktop] failed to recreate window:", error);
          });
        }
      });
    })
    .catch((error) => {
      if (startupAbort.signal.aborted && error === startupAbort.signal.reason) return;
      logCrash("startup", error);
      app.quit();
    });

app.on("window-all-closed", () => {
  if (isMainWindowRecreationInProgress()) return;
  if (process.platform !== "darwin") app.quit();
});

// 退出时停止当前桌面服务和所属后台任务。
app.on("before-quit", (event) => {
  // Electron normally exits before pending filesystem operations settle.
  // During a fresh install, drain cancelled writes and discard only their stage.
  const startupSkills = botProfiles.pending;
  if (startupSkills) {
    event.preventDefault();
    if (!startupAbort.signal.aborted) {
      startupAbort.abort();
      void startupSkills.then(() => app.quit(), () => app.quit());
    }
    return;
  }
  startupAbort.abort();
  clearTimeout(hermesApiRuntimeReloadTimer);
  closeBotWebappPanes?.();
  stopNativeCanvasWork();
  closePortableHermesRuntime();
  desktopServices.stop();
  hermesRenderer.close();
  stopSimpaiOnExit();
  try {
    const stoppedWorkers = stopAllProjectWorkersOnExit();
    if (stoppedWorkers > 0) console.log(`[oxlyc:desktop] stopped ${stoppedWorkers} Kanban worker(s) on quit`);
  } catch (error) {
    console.error("[oxlyc:desktop] failed to stop Kanban workers on quit:", error);
  }
  hermesRuntimeManager.stop();
  try { botCatalog?.close(); } catch { console.warn('[bots] 未能清理临时模型配置。'); }
  // Qoder 本机文本后端：关监听。不动 catalog 的 enabled——下次启动仍按用户开关恢复。
  stopQoderAgentBackendOnQuit();
  stopWorkBuddyAgentBackendOnQuit();
  stopCodexAgentBackendOnQuit();
  stopAntigravityAgentBackendOnQuit();
  stopDoubaoAgentBackendOnQuit();
  // 能力核退出清理：清实例广告 + 关 RPC，让外部探测立刻知道「app 已关」。同步、不抛。
  stopDesktopCapabilityCore();
});
