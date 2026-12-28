import { uiText } from '../i18n/uiText'
import fs from "node:fs";
import path from "node:path";
import { createHash } from "node:crypto";
import { execFileSync, spawn, type ChildProcessWithoutNullStreams } from "node:child_process";
import { app, dialog, ipcMain } from "electron";
import { writeAsset } from "../assets/projectAssetStore";
import { LoraLibrary } from "./loraLibrary";
import { simpaiStopCandidates, type SimpaiProcessInfo } from "./processOwnership";
import { simpaiLaunchArguments } from "./launchProcess";

const CONFIG_FILE = "simpai-connection.json";
const DEFAULT_BASE_URL = "http://127.0.0.1:8191";
const KNOWN_PROBE_TIMEOUT = 3500;
const MAX_SAVED_RUNS = 128;
const RUN = "/canvas-workbench/run-node";
const POLL = "/canvas-workbench/poll-run";
const CONTROL = "/canvas-workbench/control-run";
const UNREACHABLE = "[CTHINK_UNREACHABLE]";
type ConnectionConfig = { baseUrl?: string; installDir?: string; runHosts?: Record<string, string> };
let activeBaseUrl = "";
let launchedProcess: ChildProcessWithoutNullStreams | null = null;
let launchLogTail = "";
let nextPresenceDiscovery = 0;
let presenceRequest: Promise<{ ok: boolean; baseUrl?: string }> | null = null;

function servicePresence(): Promise<{ ok: boolean; baseUrl?: string }> {
  if (presenceRequest) return presenceRequest;
  presenceRequest = (async () => {
    const wasConnected = Boolean(activeBaseUrl);
    const candidates = [...new Set([activeBaseUrl, savedBaseUrl(), DEFAULT_BASE_URL].filter(Boolean))];
    const checked = await Promise.all(candidates.map(async (baseUrl) => (await probe(baseUrl, KNOWN_PROBE_TIMEOUT)) ? baseUrl : ""));
    const found = checked.find(Boolean);
    if (found) { activeBaseUrl = found; return { ok: true, baseUrl: found }; }
    if (wasConnected) { activeBaseUrl = ""; return { ok: false }; }
    if (Date.now() >= nextPresenceDiscovery) {
      nextPresenceDiscovery = Date.now() + 30_000;
      try { return { ok: true, baseUrl: await discover(true) }; } catch { /* unavailable */ }
    }
    return { ok: false };
  })().finally(() => { presenceRequest = null; });
  return presenceRequest;
}

type LaunchState = "stopped" | "starting" | "running" | "stopping" | "error";
type LaunchStatus = {
  state: LaunchState;
  percent: number;
  message: string;
  error?: string;
  baseUrl?: string;
  needsInstallDir?: boolean;
  installDir?: string;
};

let launchStatus: LaunchStatus = { state: "stopped", percent: 0, get message() { return uiText('cThinkAiIsNotRunning') } };

function connectionConfig(): ConnectionConfig {
  try {
    const value = JSON.parse(fs.readFileSync(path.join(app.getPath("userData"), CONFIG_FILE), "utf8"));
    return value && typeof value === "object" && !Array.isArray(value) ? value : {};
  } catch {
    return {};
  }
}

function parseApiBody(value: unknown): Record<string, unknown> {
  let next = value;
  if (typeof next === "string") {
    try {
      next = JSON.parse(next);
    } catch {
      /* validated below */
    }
  }
  return next && typeof next === "object" ? (next as Record<string, unknown>) : {};
}

function localOrigin(value: unknown): string {
  if (typeof value !== "string") return "";
  try {
    const url = new URL(value);
    if (url.protocol !== "http:" || !["127.0.0.1", "localhost", "[::1]"].includes(url.hostname)) return "";
    if (url.username || url.password || url.search || url.hash || url.pathname !== "/") return "";
    return url.origin;
  } catch {
    return "";
  }
}

function savedBaseUrl(): string {
  return localOrigin(connectionConfig().baseUrl);
}

function rememberConnection(patch: ConnectionConfig, required = false): void {
  const current = connectionConfig();
  const next = { ...current, ...patch };
  try {
    fs.writeFileSync(path.join(app.getPath("userData"), CONFIG_FILE), JSON.stringify(next));
  } catch (error) {
    if (required) throw error;
    /* a cache failure must not block local generation */
  }
}

function rememberBaseUrl(baseUrl: string): void {
  activeBaseUrl = baseUrl;
  rememberConnection({ baseUrl });
}

function isSimpaiInstallDir(candidate: string): boolean {
  return fs.existsSync(path.join(candidate, "python_embeded", process.platform === "win32" ? "python.exe" : "python")) &&
    fs.existsSync(path.join(candidate, "SimpAI_Studio", "entry_without_update.py"));
}

function resolveSimpaiInstallDir(input: string): string | null {
  const selected = path.resolve(input.trim().replace(/^"|"$/g, ""));
  const candidates = [
    selected,
    path.join(selected, "SimpAI_win_dev"),
    path.join(selected, "SimpAI", "SimpAI_win_dev"),
    path.basename(selected).toLowerCase() === "simpai_studio" ? path.dirname(selected) : "",
    path.basename(selected).toLowerCase() === "python_embeded" ? path.dirname(selected) : "",
  ].filter(Boolean);
  return [...new Set(candidates)].find(isSimpaiInstallDir) || null;
}

function findSimpaiInstallDir(): string | null {
  const saved = connectionConfig().installDir;
  const driveRoots = process.platform === "win32"
    ? "ABCDEFGHIJKLMNOPQRSTUVWXYZ".split("").map((drive) => `${drive}:\\SimpAI\\SimpAI_win_dev`)
    : [];
  const candidates = [
    saved,
    process.env.SIMPAI_HOME,
    path.join(app.getPath("home"), "SimpAI", "SimpAI_win_dev"),
    ...driveRoots,
  ].filter((value): value is string => Boolean(value));
  const match = [...new Set(candidates.map((value) => path.resolve(value)))].find(isSimpaiInstallDir) || null;
  if (!match) return null;
  rememberConnection({ installDir: match });
  return match;
}

function simpaiInstallDir(): string {
  const match = findSimpaiInstallDir();
  if (!match) throw new Error("未找到 C-Think AI 安装目录，请选择或输入 C-Think AI 文件夹。");
  return match;
}

function saveSimpaiInstallDir(input: string): { ok: boolean; installDir?: string; error?: string } {
  if (!input.trim()) return { ok: false, error: "请输入 C-Think AI 安装目录" };
  const installDir = resolveSimpaiInstallDir(input);
  if (!installDir) {
    return {
      ok: false,
      error: "所选目录不是有效的 C-Think AI 安装目录：缺少内置运行环境或服务启动文件。",
    };
  }
  try {
    rememberConnection({ installDir }, true);
  } catch {
    return { ok: false, error: "目录保存失败，请检查本机配置目录的写入权限后重试。" };
  }
  launchStatus = { state: "stopped", percent: 0, message: uiText('cThinkAiFolderSet'), installDir };
  return { ok: true, installDir };
}

function updateLaunchFromOutput(chunk: Buffer): void {
  const output = chunk.toString("utf8").trim();
  if (!output || launchStatus.state !== "starting") return;
  const compact = output.replace(/\s+/g, " ").slice(-500);
  launchLogTail = `${launchLogTail} ${compact}`.trim().slice(-1800);
  const lower = compact.toLowerCase();
  let percent = Math.max(launchStatus.percent, 18);
  let message = "C-Think AI 正在加载运行环境…";
  if (/install|download|depend|依赖|下载/.test(lower)) {
    percent = Math.max(percent, 32);
    message = "C-Think AI 正在检查运行依赖…";
  }
  if (/comfy|8187|backend|后端/.test(lower)) {
    percent = Math.max(percent, 58);
    message = "C-Think AI 后端正在启动…";
  }
  if (/gradio|running on|local url|8191|frontend|前端/.test(lower)) {
    percent = Math.max(percent, 82);
    message = "C-Think AI 界面已启动，正在等待接口就绪…";
  }
  launchStatus = { state: "starting", percent, message };
}

async function waitForLaunchedService(child: ChildProcessWithoutNullStreams): Promise<void> {
  const startedAt = Date.now();
  while (launchedProcess === child && launchStatus.state === "starting" && Date.now() - startedAt < 240_000) {
    try {
      const baseUrl = await discover(true);
      if (launchedProcess !== child || launchStatus.state !== "starting") return;
      launchStatus = { state: "running", percent: 100, message: uiText('cThinkAiStarted'), baseUrl };
      return;
    } catch {
      await new Promise((resolve) => setTimeout(resolve, 1200));
    }
  }
  if (launchedProcess === child && launchStatus.state === "starting") {
    launchStatus = {
      state: "error",
      percent: launchStatus.percent,
      message: uiText('cThinkAiStartupTimedOut'),
      error: [
        "启动进程仍在运行，但 240 秒内没有检测到可用的 C-Think AI 接口。请检查端口占用和运行依赖。",
        launchLogTail ? `最后的启动日志：${launchLogTail}` : "没有收到启动日志。",
      ].join(" "),
    };
  }
}

async function launchSimpai(): Promise<LaunchStatus> {
  if (launchStatus.state === "stopping") return launchStatus;
  try {
    const baseUrl = await discover(true);
    launchStatus = { state: "running", percent: 100, message: uiText('cThinkAiStarted'), baseUrl };
    return launchStatus;
  } catch {
    /* start below */
  }
  // A slow catalog does not mean the owned Python process has exited.
  if (launchedProcess && launchedProcess.exitCode === null && !launchedProcess.killed) {
    if (launchStatus.state !== "starting") {
      launchStatus = { state: "starting", percent: 6, message: uiText('requestingCThinkAiStartup') };
      void waitForLaunchedService(launchedProcess);
    }
    return launchStatus;
  }
  try {
    const installDir = simpaiInstallDir();
    const executable = path.join(installDir, "python_embeded", process.platform === "win32" ? "python.exe" : "python");
    launchStatus = { state: "starting", percent: 6, message: uiText('creatingTheCThinkAiProcess') };
    launchLogTail = "";
    const child = spawn(executable, simpaiLaunchArguments([
      path.join("SimpAI_Studio", "entry_without_update.py"),
      "--listen",
      "0.0.0.0",
      "--models-root",
      "../../SimpleModels",
      "--userhome-path",
      "../../users",
    ]), {
      cwd: installDir,
      windowsHide: true,
      env: { ...process.env, PYTHONUTF8: "1", PYTHONIOENCODING: "utf-8", PYTHONUNBUFFERED: "1" },
    });
    launchedProcess = child;
    child.stdout.on("data", updateLaunchFromOutput);
    child.stderr.on("data", updateLaunchFromOutput);
    child.once("error", (error) => {
      if (launchedProcess !== child) return;
      launchStatus = { state: "error", percent: launchStatus.percent, message: uiText('cThinkAiFailedToStart'), error: error.message };
      launchedProcess = null;
    });
    child.once("exit", (code, signal) => {
      if (launchedProcess !== child) return;
      if (launchStatus.state === "starting") {
        launchStatus = {
          state: "error",
          percent: launchStatus.percent,
          message: uiText('cThinkAiFailedToStart'),
          error: [
            `C-Think AI 进程提前退出（退出码 ${String(code ?? "无")}，信号 ${String(signal ?? "无")}）。`,
            launchLogTail ? `最后的启动日志：${launchLogTail}` : "没有收到启动日志。",
          ].join(" "),
        };
      } else if (launchStatus.state === "running") {
        launchStatus = { state: "stopped", percent: 0, message: uiText('cThinkAiIsNotRunning') };
      }
      launchedProcess = null;
    });
    void waitForLaunchedService(child);
  } catch (error) {
    const missingInstallDir = !findSimpaiInstallDir();
    launchStatus = {
      state: "error",
      percent: 0,
      message: uiText('cThinkAiFailedToStart'),
      error: error instanceof Error ? error.message : String(error),
      needsInstallDir: missingInstallDir,
    };
  }
  return launchStatus;
}

function simpaiProcessIds(discover: boolean): number[] {
  const trackedPid = launchedProcess && launchedProcess.exitCode === null && !launchedProcess.killed ? launchedProcess.pid : undefined;
  const installDir = connectionConfig().installDir;
  if (!discover || !installDir || process.platform !== "win32") return simpaiStopCandidates([], installDir, trackedPid, false);
  try {
    const output = execFileSync("powershell.exe", [
      "-NoProfile",
      "-NonInteractive",
      "-Command",
      "$ErrorActionPreference='SilentlyContinue'; @(Get-CimInstance Win32_Process | Where-Object { $_.Name -eq 'python.exe' -or $_.Name -eq 'pythonw.exe' } | Select-Object ProcessId,ExecutablePath,CommandLine) | ConvertTo-Json -Compress",
    ], { encoding: "utf8", windowsHide: true, timeout: 6000 });
    const parsed = JSON.parse(output || '[]') as SimpaiProcessInfo[] | SimpaiProcessInfo;
    return simpaiStopCandidates(Array.isArray(parsed) ? parsed : [parsed], installDir, trackedPid, true);
  } catch {
    /* the tracked child pid is still available when process discovery fails */
  }
  return simpaiStopCandidates([], installDir, trackedPid, false);
}

function terminateSimpaiProcessesSync(discover = false): number {
  const pids = simpaiProcessIds(discover);
  pids.forEach((pid) => {
    try {
      if (process.platform === "win32") {
        execFileSync("taskkill.exe", ["/PID", String(pid), "/T", "/F"], { windowsHide: true, timeout: 8000, stdio: "ignore" });
      } else {
        process.kill(pid, "SIGTERM");
      }
    } catch {
      /* a parent process may already have terminated this child process */
    }
  });
  launchedProcess = null;
  activeBaseUrl = "";
  return pids.length;
}

async function stopSimpai(): Promise<LaunchStatus> {
  launchStatus = { state: "stopping", percent: 100, message: uiText('stoppingCThinkAi') };
  const knownUrl = activeBaseUrl || savedBaseUrl() || DEFAULT_BASE_URL;
  const stopped = terminateSimpaiProcessesSync(true);
  for (let attempt = 0; attempt < 20; attempt += 1) {
    if (!(await probe(knownUrl))) {
      launchStatus = { state: "stopped", percent: 0, message: uiText('cThinkAiStopped') };
      return launchStatus;
    }
    await new Promise((resolve) => setTimeout(resolve, 400));
  }
  launchStatus = {
    state: "error",
    percent: 100,
    message: uiText('couldNotStopCThinkAi'),
    error: stopped
      ? "已发送停止命令，但 C-Think AI 接口仍然在线。请稍后重试。"
      : "没有找到可停止的 C-Think AI 本地进程，接口仍然在线。",
  };
  return launchStatus;
}

export function stopSimpaiOnExit(): void {
  const stopped = terminateSimpaiProcessesSync();
  if (stopped > 0) console.log(`[oxlyc:simpai] stopped ${stopped} C-Think AI process(es) on quit`);
}

// Polling is safe to repeat. For a lost submission acknowledgement, the
// renderer can only query the original run ID, never submit the job again.
class ServiceUnavailable extends Error {
  constructor(recoverable: boolean, status?: number) {
    const reason = status ? `C-Think AI HTTP ${status}` : uiText('couldNotDetectCThinkAi');
    super(recoverable ? `${UNREACHABLE} ${reason}` : reason);
  }
}

function failedBeforeSend(error: unknown): boolean {
  const cause = error instanceof Error ? error.cause ?? error : error;
  const code = (cause as { code?: string } | undefined)?.code;
  return !!code && ["ECONNREFUSED", "ENOTFOUND", "EAI_AGAIN", "ENETUNREACH", "EHOSTUNREACH", "UND_ERR_CONNECT_TIMEOUT"].includes(code);
}

async function post(
  baseUrl: string,
  endpoint: string,
  payload: unknown,
  timeoutMs = 5000,
): Promise<Record<string, unknown>> {
  const data = JSON.stringify(payload ?? {});
  let response: Response;
  try {
    response = await fetch(`${baseUrl}${endpoint}`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: data,
      redirect: "error",
      signal: AbortSignal.timeout(timeoutMs),
    });
  } catch (error) {
    throw new ServiceUnavailable(endpoint === POLL || (endpoint === RUN && !failedBeforeSend(error)));
  }
  const temporary = response.status >= 500 || response.status === 408 || response.status === 429;
  let body: Record<string, unknown>;
  try {
    body = parseApiBody(await response.json());
  } catch {
    if (!response.ok && !temporary) throw new Error(`C-Think AI HTTP ${response.status}`);
    const uncertainRun = endpoint === RUN && (response.ok || response.status >= 500);
    throw new ServiceUnavailable(endpoint === POLL || uncertainRun, response.ok ? undefined : response.status);
  }
  if (endpoint === POLL && temporary) throw new ServiceUnavailable(true, response.status);
  if (!response.ok || body.ok === false)
    throw new Error(String(body.details || body.error || body.detail || body.message || `C-Think AI HTTP ${response.status}`));
  if (endpoint === POLL && !body.state) {
    if (body.details || body.error) throw new Error(String(body.details || body.error));
    throw new ServiceUnavailable(true);
  }
  return body;
}

async function getJson(baseUrl: string, endpoint: string, timeoutMs = 5000): Promise<Record<string, unknown>> {
  const response = await fetch(`${baseUrl}${endpoint}`, { signal: AbortSignal.timeout(timeoutMs) });
  const body = parseApiBody(await response.json());
  if (!response.ok) throw new Error(`C-Think AI HTTP ${response.status}`);
  return body;
}

async function probe(baseUrl: string, timeoutMs = 700): Promise<boolean> {
  try {
    const body = await post(baseUrl, "/canvas-workbench/preset-catalog", {}, timeoutMs);
    return (
      body.ok === true &&
      Array.isArray(body.presets) &&
      body.presets.some((item) => {
        const row = item as Record<string, unknown>;
        return typeof row.name === "string" && typeof row.backend_engine === "string";
      })
    );
  } catch {
    return false;
  }
}

async function discover(force = false): Promise<string> {
  const preferred = new Set([force ? "" : activeBaseUrl, savedBaseUrl(), DEFAULT_BASE_URL].filter(Boolean));
  for (const candidate of preferred) {
    if (await probe(candidate, KNOWN_PROBE_TIMEOUT)) {
      if (candidate !== activeBaseUrl || force) rememberBaseUrl(candidate);
      return candidate;
    }
  }
  const ports = Array.from({ length: 100 }, (_, index) => 8186 + index)
    .filter(port => !preferred.has(`http://127.0.0.1:${port}`));
  for (let offset = 0; offset < ports.length; offset += 10) {
    const found = await Promise.all(
      ports.slice(offset, offset + 10).map(async (port) => {
        const candidate = `http://127.0.0.1:${port}`;
        return (await probe(candidate)) ? candidate : "";
      }),
    );
    const match = found.find(Boolean);
    if (match) {
      rememberBaseUrl(match);
      return match;
    }
  }
  throw new Error("没有找到正在运行的 C-Think AI，请先启动 C-Think AI");
}

async function call(endpoint: string, payload: unknown, timeoutMs?: number): Promise<Record<string, unknown>> {
  const baseUrl = await discover();
  try {
    return await post(baseUrl, endpoint, payload, timeoutMs);
  } catch (firstError) {
    if (!(firstError instanceof ServiceUnavailable) || endpoint === "/canvas-workbench/preset-model-downloads") throw firstError;
    const nextUrl = await discover(true).catch(() => "");
    if (!nextUrl || nextUrl === baseUrl) throw firstError;
    return post(nextUrl, endpoint, payload, timeoutMs);
  }
}

function runKey(payload: unknown): string {
  const id = (payload as { run_id?: unknown } | null)?.run_id;
  if (typeof id !== "string" || !id.trim()) throw new Error("C-Think AI: missing run_id");
  return createHash("sha256").update(id).digest("hex");
}

// The catalog may be busy during generation. A submitted job belongs to its
// original local service, regardless of subsequent discovery/presence results.
// Persist only bounded local routing metadata, never a project URL or payload.
function registerRunHandlers(): void {
  const hosts = new Map<string, string>();
  for (const [key, value] of Object.entries(connectionConfig().runHosts ?? {}).slice(-MAX_SAVED_RUNS)) {
    const origin = localOrigin(value);
    if (/^[a-f0-9]{64}$/.test(key) && origin) hosts.set(key, origin);
  }
  function bind(key: string, baseUrl: string) {
    hosts.set(key, baseUrl);
    if (hosts.size > MAX_SAVED_RUNS) hosts.delete(hosts.keys().next().value!);
    rememberConnection({ runHosts: Object.fromEntries(hosts) });
  }

  ipcMain.handle("oxlyc:simpai:run", async (_event, payload) => {
    const key = runKey(payload);
    if (hosts.has(key)) throw new Error("C-Think AI: duplicate run_id");
    const baseUrl = await discover();
    // Discovery yields to concurrent requests for the same ID.
    if (hosts.has(key)) throw new Error("C-Think AI: duplicate run_id");
    // The request can reach the service even when its response is lost.
    bind(key, baseUrl);
    return post(baseUrl, RUN, payload, 30_000);
  });
  ipcMain.handle("oxlyc:simpai:poll", async (_event, payload) => {
    const key = runKey(payload);
    const original = hosts.get(key);
    // Older Dopi versions saved only the last service. Only a successful
    // read of that job may establish ownership for subsequent control calls.
    const baseUrl = original ?? savedBaseUrl();
    if (!baseUrl) throw new ServiceUnavailable(true);
    const record = await post(baseUrl, POLL, payload, 15_000);
    if (record.run_id != null && record.run_id !== payload.run_id) throw new Error("C-Think AI returned a different run ID");
    if (!original && !hosts.has(key)) bind(key, baseUrl);
    return record;
  });
  ipcMain.handle("oxlyc:simpai:control", async (_event, payload) => {
    const baseUrl = hosts.get(runKey(payload));
    if (!baseUrl) throw new Error("C-Think AI: unknown run_id");
    return post(baseUrl, CONTROL, payload, 15_000);
  });
}

function outputContentType(filePath: string): string {
  const ext = path.extname(filePath).toLowerCase();
  return (
    (
      {
        ".mp4": "video/mp4",
        ".webm": "video/webm",
        ".png": "image/png",
        ".jpg": "image/jpeg",
        ".jpeg": "image/jpeg",
        ".wav": "audio/wav",
        ".mp3": "audio/mpeg",
      } as Record<string, string>
    )[ext] || "application/octet-stream"
  );
}

export function registerSimpaiIpc(): void {
  ipcMain.handle("oxlyc:simpai:presence", () => servicePresence());
  const loras = new LoraLibrary(simpaiInstallDir, () => app.getPath("userData"));
  ipcMain.handle("oxlyc:simpai:lora-details", (_event, payload) => loras.details(payload.names, payload.includePreview !== false));
  ipcMain.handle("oxlyc:simpai:save-lora", (_event, payload) => loras.save(payload));
  ipcMain.handle("oxlyc:simpai:model-downloads", (_event, payload) =>
    call("/canvas-workbench/preset-model-downloads", payload, 30_000),
  );
  ipcMain.handle("oxlyc:simpai:discover", async (_event, payload) => {
    try {
      return { ok: true, baseUrl: await discover(Boolean(payload?.force)) };
    } catch (error) {
      return { ok: false, error: error instanceof Error ? error.message : String(error) };
    }
  });
  ipcMain.handle("oxlyc:simpai:launch", () => launchSimpai());
  ipcMain.handle("oxlyc:simpai:install-location", () => {
    const installDir = findSimpaiInstallDir();
    return installDir
      ? { ok: true, installDir }
      : { ok: false, error: "未检测到 C-Think AI 安装目录" };
  });
  ipcMain.handle("oxlyc:simpai:set-install-location", (_event, payload) =>
    saveSimpaiInstallDir(String(payload?.installDir || "")),
  );
  ipcMain.handle("oxlyc:simpai:pick-install-location", async () => {
    const result = await dialog.showOpenDialog({
      title: uiText('selectTheCThinkAiInstallationFolder'),
      defaultPath: findSimpaiInstallDir() || undefined,
      buttonLabel: "选择此文件夹",
      properties: ["openDirectory"],
    });
    if (result.canceled || !result.filePaths[0]) return { ok: false, canceled: true };
    return saveSimpaiInstallDir(result.filePaths[0]);
  });
  ipcMain.handle("oxlyc:simpai:stop", () => stopSimpai());
  ipcMain.handle("oxlyc:simpai:launch-status", async () => {
    if (launchStatus.state !== "starting" && launchStatus.state !== "stopping") {
      try {
        const baseUrl = await discover(false);
        launchStatus = { state: "running", percent: 100, message: uiText('cThinkAiStarted'), baseUrl };
      } catch {
        if (launchStatus.state === "running") launchStatus = { state: "stopped", percent: 0, message: uiText('cThinkAiIsNotRunning') };
      }
    }
    return launchStatus;
  });
  ipcMain.handle("oxlyc:simpai:presets", async () => {
    try {
      const body = await call("/canvas-workbench/preset-catalog", {});
      const translations = await getJson(activeBaseUrl, "/file=language/cn.json").catch(() => ({}));
      return {
        ok: true,
        baseUrl: activeBaseUrl,
        presets: Array.isArray(body.presets) ? body.presets : [],
        translations,
      };
    } catch (error) {
      return { ok: false, presets: [], error: error instanceof Error ? error.message : String(error) };
    }
  });
  ipcMain.handle("oxlyc:simpai:model-catalog", async (_event, payload: { presetNode?: Record<string, unknown> }) => {
    return call("/canvas-workbench/model-catalog", {
      preset_node: payload?.presetNode || {},
      use_model_filter: true,
    });
  });
  ipcMain.handle("oxlyc:simpai:model-status", (_event, payload) =>
    call("/canvas-workbench/preset-model-status", payload, 30_000),
  );
  ipcMain.handle("oxlyc:simpai:dry-run", (_event, payload) => call("/canvas-workbench/dry-run", payload, 30_000));
  registerRunHandlers();
  ipcMain.handle("oxlyc:simpai:import-output", async (_event, payload) => {
    const projectId = String(payload?.projectId || "").trim();
    const filePath = path.resolve(String(payload?.path || ""));
    if (!projectId) throw new Error("projectId is required");
    if (!fs.existsSync(filePath) || !fs.statSync(filePath).isFile()) throw new Error("C-Think AI 输出文件不存在");
    return writeAsset(projectId, fs.readFileSync(filePath), path.basename(filePath), outputContentType(filePath), {
      kind: payload?.kind || "generated",
      originalName: path.basename(filePath),
      provider: "simpai-local",
    });
  });
}
