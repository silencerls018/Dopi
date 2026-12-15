// 全局截图热键的 IPC 注册（main.ts 已顶到 800 行上限，新增 IPC 一律外挂成 registrar）。
import { ipcMain, type IpcMainInvokeEvent } from "electron";
import { watchCanvasProjectWindow } from "../ai/canvasProjectWindow";
import { getMainWindow } from "../mainWindowRegistry";
import type { ScreenshotTarget, ScreenshotCommit } from "../shared/canvasScreenshot";
import { commitScreenshot, discardScreenshot, setScreenshotTarget } from "./screenshotSession";

function checkOwner(event: IpcMainInvokeEvent) {
  if (event.sender !== getMainWindow()?.webContents || !event.senderFrame || event.senderFrame !== event.sender.mainFrame) {
    throw new Error("Screenshot controls require the main window");
  }
}

export function registerScreenshotIpc(): void {
  ipcMain.handle("oxlyc:screenshot:get", async () => {
    const { readScreenshotHotkeyPrefs, screenAccessStatus, isScreenshotHotkeyRegistered } = await import("./screenshotHotkey");
    const prefs = readScreenshotHotkeyPrefs();
    // 只读查询不该有副作用（别在这儿重装热键）；registered 用「当前是否真注册着」回答。
    return { ...prefs, registered: isScreenshotHotkeyRegistered(prefs.accelerator), screenAccess: screenAccessStatus() };
  });

  ipcMain.handle("oxlyc:screenshot:set", async (event, payload) => {
    checkOwner(event);
    const { applyScreenshotHotkey, writeScreenshotHotkeyPrefs } = await import("./screenshotHotkey");
    // 落盘 + 立刻生效（改完不用重启）。返回的 registered 会告诉 UI 这组键有没有被别的应用占掉。
    return applyScreenshotHotkey(writeScreenshotHotkeyPrefs(payload));
  });

  ipcMain.handle("oxlyc:screenshot:open-permission-settings", async () => {
    const { openScreenRecordingSettings } = await import("./screenshotHotkey");
    await openScreenRecordingSettings();
    return { ok: true };
  });

  // Test harness invokes the same callback with a synthetic desktop source.
  if (process.env.OXLYC_E2E === "1") {
    ipcMain.handle("oxlyc:screenshot:e2e-capture", async (event) => {
      checkOwner(event);
      const { captureScreenToCanvas } = await import("./screenshotHotkey");
      await captureScreenToCanvas();
      return { ok: true };
    });
  }

  let detach: (() => void) | undefined;
  function release() {
    setScreenshotTarget(null);
    detach?.();
    detach = undefined;
  }
  ipcMain.handle("oxlyc:screenshot:set-target", (event, target: ScreenshotTarget | null) => {
    checkOwner(event);
    release();
    if (target !== null) {
      if (![target?.projectId, target?.canvasId, target?.token].every(v => typeof v === 'string' && v.trim())) {
        throw new Error("Invalid screenshot target");
      }
      setScreenshotTarget(target);
      detach = watchCanvasProjectWindow(event.sender, target.projectId, release);
    }
    return { ok: true };
  });
  ipcMain.handle("oxlyc:screenshot:discard", (event, id) => {
    checkOwner(event);
    discardScreenshot(id);
    return { ok: true };
  });
  ipcMain.handle("oxlyc:screenshot:commit", async (event, payload: ScreenshotCommit) => {
    checkOwner(event);
    const { writeAsset } = await import("../assets/projectAssetStore");
    return commitScreenshot(payload, (projectId, bytes) => {
      const record = writeAsset(projectId, bytes, `screenshot-${Date.now()}.png`, "image/png",
        { kind: "generated", source: "screen-capture" }) as { data?: { url?: string } };
      return record?.data?.url ?? "";
    });
  });
}
