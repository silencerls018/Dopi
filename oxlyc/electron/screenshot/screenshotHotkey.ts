// The global shortcut is opt-in. Only an explicit confirmation may write project media.
import { app, desktopCapturer, globalShortcut, screen, shell, systemPreferences } from "electron";
import path from "node:path";
import { getSettingsRoot, ensureDir, readJson } from "../runtimePaths";
import { writeJsonFileAtomic } from "../jsonFile";
import { getMainWindow } from "../mainWindowRegistry";
import { discardScreenshot, hasPendingScreenshot, previewScreenshot, screenshotTarget } from "./screenshotSession";

const PREFS_FILE = "screenshot-hotkey-prefs.json";

export type ScreenshotHotkeyPrefs = {
  enabled: boolean;
  accelerator: string;
};

/** 默认键 ⌥⇧Q：避开 ⌘⇧Q（macOS 注销）、⌘⇧3/4/5（系统截图）这些已被占死的组合。 */
export const DEFAULT_SCREENSHOT_HOTKEY: ScreenshotHotkeyPrefs = {
  enabled: false,
  accelerator: "Alt+Shift+Q",
};

export function normalizeScreenshotHotkeyPrefs(value: unknown): ScreenshotHotkeyPrefs {
  const raw = (value && typeof value === "object" ? value : {}) as Record<string, unknown>;
  const accelerator = typeof raw.accelerator === "string" ? raw.accelerator.trim() : "";
  return {
    enabled: raw.enabled === true,
    accelerator: accelerator || DEFAULT_SCREENSHOT_HOTKEY.accelerator,
  };
}

function prefsPath(): string {
  return path.join(getSettingsRoot(), PREFS_FILE);
}

export function readScreenshotHotkeyPrefs(): ScreenshotHotkeyPrefs {
  return normalizeScreenshotHotkeyPrefs(readJson<unknown>(prefsPath(), DEFAULT_SCREENSHOT_HOTKEY));
}

export function writeScreenshotHotkeyPrefs(next: unknown): ScreenshotHotkeyPrefs {
  const normalized = normalizeScreenshotHotkeyPrefs(next);
  ensureDir(getSettingsRoot());
  writeJsonFileAtomic(prefsPath(), normalized);
  return normalized;
}

export type ScreenshotHotkeyStatus = {
  enabled: boolean;
  accelerator: string;
  /** 键真的抢到了吗（被别的应用占用时 register 静默返回 false）。 */
  registered: boolean;
  /** macOS 屏幕录制权限：granted / denied / restricted / not-determined / unknown。 */
  screenAccess: string;
};

/** 当前已注册的那一组键——改键时要先撤掉旧的，否则会越积越多。 */
let registeredAccelerator = "";

export function screenAccessStatus(): string {
  if (process.platform !== "darwin") return "granted";
  try {
    return systemPreferences.getMediaAccessStatus("screen");
  } catch {
    return "unknown";
  }
}

function unregisterCurrent(): void {
  if (!registeredAccelerator) return;
  try {
    globalShortcut.unregister(registeredAccelerator);
  } catch {
    /* 已经没了也无所谓 */
  }
  registeredAccelerator = "";
}

/** 按当前设置装/卸热键。设置改动、启动、退出都走它（单一装卸点）。 */
export function applyScreenshotHotkey(prefs?: ScreenshotHotkeyPrefs): ScreenshotHotkeyStatus {
  const config = prefs ?? readScreenshotHotkeyPrefs();
  unregisterCurrent();
  let registered = false;
  if (config.enabled && config.accelerator) {
    try {
      registered = globalShortcut.register(config.accelerator, () => {
        void captureScreenToCanvas().catch((error) => {
          console.error("[oxlyc:screenshot] capture failed:", error);
        });
      });
    } catch {
      registered = false;
    }
    if (registered) registeredAccelerator = config.accelerator;
  }
  return {
    enabled: config.enabled,
    accelerator: config.accelerator,
    registered,
    screenAccess: screenAccessStatus(),
  };
}

/** 这组键现在真注册着吗（被别的应用抢走时 isRegistered 也返回 false）。 */
export function isScreenshotHotkeyRegistered(accelerator: string): boolean {
  if (!accelerator) return false;
  try {
    return globalShortcut.isRegistered(accelerator) && registeredAccelerator === accelerator;
  } catch {
    return false;
  }
}

export function disposeScreenshotHotkey(): void {
  unregisterCurrent();
  try {
    globalShortcut.unregisterAll();
  } catch {
    /* 退出路径，best-effort */
  }
}

/** 指路系统设置的屏幕录制页（macOS 没法程序化申请这项权限，只能带用户过去）。 */
export async function openScreenRecordingSettings(): Promise<void> {
  if (process.platform !== "darwin") return;
  await shell.openExternal("x-apple.systempreferences:com.apple.preference.security?Privacy_ScreenCapture");
}

/** 抓「鼠标所在那块屏」——多显示器下抓主屏是错的，用户正看着的才是他要的。 */
function displayUnderCursor(): Electron.Display {
  const point = screen.getCursorScreenPoint();
  return screen.getDisplayNearestPoint(point);
}

let capturing = false;

export async function captureScreenToCanvas(): Promise<void> {
  const win = getMainWindow();
  if (!win || capturing) return;
  const owner = screenshotTarget();
  const reveal = () => { win.show(); win.focus(); };
  if (!owner) {
    win.webContents.send("oxlyc:screenshot:failed", { reason: "no-project" });
    reveal();
    return;
  }
  if (hasPendingScreenshot()) { reveal(); return; }
  const access = screenAccessStatus();
  if (access !== "granted") {
    win.webContents.send("oxlyc:screenshot:denied", { screenAccess: access });
    reveal();
    return;
  }

  capturing = true;
  try {
    const display = displayUnderCursor();
    const scale = display.scaleFactor || 1;
    const sources = await desktopCapturer.getSources({
      types: ["screen"],
      thumbnailSize: {
        width: Math.round(display.size.width * scale),
        height: Math.round(display.size.height * scale),
      },
    });
    if (owner !== screenshotTarget() || win !== getMainWindow()) return;
    const source = sources.find(item => item.display_id === String(display.id))
      ?? (sources.length === 1 && !sources[0].display_id ? sources[0] : undefined);
    if (!source) throw new Error("Screen unavailable");
    const preview = previewScreenshot(owner, source.thumbnail);
    try {
      win.webContents.send("oxlyc:screenshot:captured", preview);
    } catch (error) {
      discardScreenshot(preview.id);
      throw error;
    }
    reveal();
  } catch (error) {
    if (owner !== screenshotTarget() || win !== getMainWindow()) return;
    console.error("[oxlyc:screenshot] capture failed:", error);
    win.webContents.send("oxlyc:screenshot:failed", { reason: "capture" });
    reveal();
  } finally {
    capturing = false;
  }
}

app.on("will-quit", () => {
  // 不撤会一直占着用户的全局键（哪怕 oxlyc 已经退了）。
  disposeScreenshotHotkey();
});
