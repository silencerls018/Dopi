import { app, BrowserWindow, session, shell } from "electron";
import type { Rectangle, WebContents } from "electron";
import path from "node:path";
import { pathToFileURL } from "node:url";
import { setRendererTarget } from "../capabilityCore/rendererBridge";
import { installMainWindowInteractions } from "../mainWindowInteractions";
import { getMainWindow, setMainWindow } from "../mainWindowRegistry";
import { createDramaWindowController } from "./dramaLibraryWindow";
import { cthinkWindowOptions } from "./cthinkWindow";
import { windowsAppDetails } from "./windowsAppDetails";
import { appIconPath } from "./appIcon";
import { applyToolWindowIdentity } from "./toolWindowIdentity";
import { installTextEditMenu } from "./textEditMenu";
import { installMainWindowDiagnostics } from "./mainWindowDiagnostics";

export const isDesktopDev = Boolean(process.env.VITE_DEV_SERVER_URL || process.env.OXLYC_DESKTOP_DEV);
const configuredUserDataDir = String(process.env.OXLYC_ELECTRON_USER_DATA_DIR || "").trim();
const DEV_RENDERER_LOAD_ATTEMPTS = 20;
const DEV_RENDERER_LOAD_RETRY_MS = 500;
let isRecreatingMainWindow = false;
const electronBundleDir = path.resolve(__dirname, "..");

function registerDevDiagnostics(mainWindow: BrowserWindow, rendererUrl: string): void {
  if (!isDesktopDev) return;

  console.log(`[oxlyc:desktop] loading renderer: ${rendererUrl}`);
  if (configuredUserDataDir) {
    console.log(`[oxlyc:desktop] userData dir: ${configuredUserDataDir}`);
  }

  mainWindow.webContents.on("did-fail-load", (_event, errorCode, errorDescription, validatedURL) => {
    console.error(`[oxlyc:desktop] renderer load failed (${errorCode}): ${errorDescription} ${validatedURL}`);
  });
  mainWindow.webContents.on("did-finish-load", () => {
    console.log("[oxlyc:desktop] renderer did finish load");
  });
  mainWindow.webContents.on("dom-ready", () => {
    console.log("[oxlyc:desktop] renderer dom ready");
  });
  mainWindow.webContents.on("render-process-gone", (_event, details) => {
    console.error("[oxlyc:desktop] renderer process gone:", details);
  });
  mainWindow.webContents.on("preload-error", (_event, preloadPath, error) => {
    console.error(`[oxlyc:desktop] preload failed: ${preloadPath}`, error);
  });
  mainWindow.webContents.on("console-message", (details) => {
    const method = details.level === "warning" || details.level === "error" ? console.error : console.log;
    method(`[oxlyc:renderer:${details.level}] ${details.message} (${details.sourceId}:${details.lineNumber})`);
  });
}

export function getRendererUrl(): string {
  const explicit = process.env.VITE_DEV_SERVER_URL || process.env.OXLYC_RENDERER_URL;
  if (explicit) return explicit;
  if (isDesktopDev) return "http://127.0.0.1:5273";
  return pathToFileURL(path.join(electronBundleDir, "../dist/index.html")).toString();
}

function getRendererUrlWithRoute(currentUrl?: string): string {
  const rendererUrl = getRendererUrl();
  if (!currentUrl) return rendererUrl;
  try {
    const current = new URL(currentUrl);
    const routeHash = current.hash && current.hash.startsWith("#/") ? current.hash : "";
    const explicitProjectId = current.searchParams.get("projectId")?.trim() || "";
    const next = new URL(rendererUrl);
    if (routeHash) {
      next.hash = routeHash;
    } else if (explicitProjectId) {
      next.hash = `/studio?projectId=${encodeURIComponent(explicitProjectId)}`;
    }
    return next.toString();
  } catch {
    return rendererUrl;
  }
}

function isRendererEntryUrl(url: string, rendererUrl: string): boolean {
  try {
    const actual = new URL(url);
    const expected = new URL(rendererUrl);
    if (actual.protocol !== expected.protocol) return false;
    if (actual.protocol === "file:") return actual.pathname === expected.pathname;
    return actual.origin === expected.origin && actual.pathname === expected.pathname;
  } catch {
    return url === rendererUrl;
  }
}

function wait(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

async function loadRendererWithRetry(mainWindow: BrowserWindow, rendererUrl: string): Promise<void> {
  const attempts = isDesktopDev ? DEV_RENDERER_LOAD_ATTEMPTS : 1;
  let lastError: unknown;

  for (let attempt = 1; attempt <= attempts; attempt += 1) {
    try {
      await mainWindow.loadURL(rendererUrl);
      return;
    } catch (error) {
      lastError = error;
      if (!isDesktopDev || mainWindow.isDestroyed() || attempt === attempts) break;
      const message = error instanceof Error ? error.message : String(error);
      console.warn(`[oxlyc:desktop] renderer load attempt ${attempt}/${attempts} failed: ${message}`);
      await wait(DEV_RENDERER_LOAD_RETRY_MS);
    }
  }

  throw lastError instanceof Error ? lastError : new Error(String(lastError));
}

export async function createWindow(
  options: { bounds?: Rectangle; maximize?: boolean; rendererUrl?: string } = {},
): Promise<BrowserWindow> {
  const windowIconPath = appIconPath();
  const mainWindow = new BrowserWindow({
    width: options.bounds?.width ?? 1440,
    height: options.bounds?.height ?? 960,
    ...(options.bounds ? { x: options.bounds.x, y: options.bounds.y } : {}),
    minWidth: 1100,
    minHeight: 720,
    backgroundColor: "#f6f3ee",
    title: "Dopi",
    // Windows：去原生标题栏，改用渲染层自绘 windowbar（WindowControls）。
    // macOS/Linux：保留原生窗口 chrome（红绿灯/拖拽/缩放全交系统，零回归）。
    frame: process.platform !== "win32",
    // Windows 任务栏优先使用多尺寸 ICO；PNG 留给 macOS/Linux 与应用内品牌图。
    icon: windowIconPath,
    webPreferences: {
      preload: path.join(electronBundleDir, "preload.js"),
      contextIsolation: true,
      nodeIntegration: false,
      // Electron 45 requires matching sandbox settings for the about:blank
      // asset library and C-Think portals to keep their opener relationship.
      sandbox: true,
    },
  });
  if (process.platform === "win32") {
    // The development executable is electron.exe; bind the taskbar group icon
    // explicitly so Windows does not fall back to that executable's icon.
    mainWindow.setAppDetails(windowsAppDetails({
      appPath: app.getAppPath(),
      executablePath: process.execPath,
      packaged: app.isPackaged,
      canvasEdition: process.env.OXLYC_CANVAS_EDITION === "1",
      iconPath: windowIconPath,
    }));
  }
  // 主工作台启动即铺满可用桌面，同时保留系统标题栏/任务栏与窗口还原能力。
  mainWindow.maximize();
  setMainWindow(mainWindow); // 主窗口单一真相（registry）；closed 条件清理防窗口重建竞态误清新窗
  installMainWindowDiagnostics(mainWindow);
  installMainWindowInteractions(mainWindow);
  mainWindow.on("closed", () => {
    if (getMainWindow() === mainWindow) setMainWindow(null);
  });

  // Windows 自绘标题栏需要知道最大化态来切「最大化/还原」图标。窗口级监听随窗口销毁回收（无泄漏）。
  mainWindow.on("maximize", () => mainWindow.webContents.send("oxlyc:window:maximized", true));
  mainWindow.on("unmaximize", () => mainWindow.webContents.send("oxlyc:window:maximized", false));
  if (process.platform === "win32") {
    // Restore can expose the native background before Chromium presents the next frame.
    mainWindow.on("restore", () => {
      if (!mainWindow.webContents.isDestroyed()) mainWindow.webContents.invalidate();
    });
  }
  mainWindow.on("enter-full-screen", () => mainWindow.webContents.send("oxlyc:window:fullscreen", true));
  mainWindow.on("leave-full-screen", () => {
    mainWindow.webContents.send("oxlyc:window:fullscreen", false);
    // Windows 退出原生全屏后不会补发 maximize/unmaximize；主动校准自绘标题栏图标。
    mainWindow.webContents.send("oxlyc:window:maximized", mainWindow.isMaximized());
  });

  // External http(s) links (e.g. the "get your API key" link → provider console)
  // open in the user's real browser, never as a new in-app Electron window.
  const library = createDramaWindowController(mainWindow);
  mainWindow.webContents.setWindowOpenHandler(({ url, frameName }) => {
    if (url === "about:blank" && frameName === "oxlyc-drama-library") {
      return { action: "allow", overrideBrowserWindowOptions: library.options() };
    }
    const studioOptions = cthinkWindowOptions(url, frameName);
    if (studioOptions) {
      return {
        action: "allow",
        overrideBrowserWindowOptions: studioOptions,
      };
    }
    if (/^https?:\/\//i.test(url)) {
      void shell.openExternal(url);
    }
    return { action: "deny" };
  });

  mainWindow.webContents.on("did-create-window", (child, details) => {
    if (details.frameName === "oxlyc-drama-library") {
      library.attach(child);
      applyToolWindowIdentity(child, "drama-library");
    } else if (details.frameName.startsWith("oxlyc-cthink-")) {
      applyToolWindowIdentity(child, "cthink");
    } else return;
    installTextEditMenu(child);
    child.webContents.on("will-navigate", (event) => event.preventDefault());
    child.webContents.setWindowOpenHandler(() => ({ action: "deny" }));
    child.show();
  });

  const rendererUrl = options.rendererUrl || getRendererUrl();

  // 纵深防御：setWindowOpenHandler 只拦新窗口，拦不住顶层框架自身被诱导导航
  // （window.location = 'http://evil'）。一旦发生，整个 app 会变成加载远端页面的浏览器。
  // 这里把任何「离开本地渲染入口」的顶层导航一律拦下；外链改走系统浏览器。
  mainWindow.webContents.on("will-navigate", (event, url) => {
    if (isRendererEntryUrl(url, rendererUrl)) return;
    event.preventDefault();
    if (/^https?:\/\//i.test(url)) void shell.openExternal(url);
  });

  // 能力核 A 模式实时桥：登记当前窗口 webContents，让主进程把外部 MCP 的画布改动/付费确认
  // 转发进运行中的渲染层（所见即所得）。窗口销毁即清除，避免向死窗口发送。
  setRendererTarget(mainWindow.webContents);
  mainWindow.webContents.on("destroyed", () => {
    const main = getMainWindow();
    if (!main || main === mainWindow || main.webContents === mainWindow.webContents) setRendererTarget(null);
  });

  registerDevDiagnostics(mainWindow, rendererUrl);
  if (isDesktopDev) {
    try {
      await mainWindow.webContents.session.clearCache();
    } catch (error) {
      console.warn("[oxlyc:desktop] failed to clear dev session cache:", error);
    }
  }
  await loadRendererWithRetry(mainWindow, rendererUrl);

  if (isDesktopDev) {
    mainWindow.webContents.openDevTools({ mode: "detach" });
  }
  return mainWindow;
}

export function recreateMainWindowFromSender(
  sender: WebContents,
  options: { preserveRoute: boolean; reason: string },
): void {
  if (isRecreatingMainWindow) return;
  const oldWindow = BrowserWindow.fromWebContents(sender);
  const bounds = oldWindow && !oldWindow.isDestroyed() ? oldWindow.getBounds() : undefined;
  const maximize = oldWindow && !oldWindow.isDestroyed() ? oldWindow.isMaximized() : false;
  const rendererUrl = options.preserveRoute
    ? getRendererUrlWithRoute(oldWindow && !oldWindow.isDestroyed() ? oldWindow.webContents.getURL() : undefined)
    : getRendererUrl();
  isRecreatingMainWindow = true;
  if (oldWindow && !oldWindow.isDestroyed()) oldWindow.destroy();
  void Promise.all([
    session.defaultSession.clearCache().catch(() => undefined),
    session.defaultSession.clearCodeCaches({}).catch(() => undefined),
  ])
    .then(() => createWindow({ bounds, maximize, rendererUrl }))
    .then((nextWindow) => nextWindow.focus())
    .catch((error) => {
      console.error(`[oxlyc:desktop] failed to recreate window for ${options.reason}:`, error);
    })
    .finally(() => {
      isRecreatingMainWindow = false;
    });
}

export function isMainWindowRecreationInProgress(): boolean {
  return isRecreatingMainWindow;
}
