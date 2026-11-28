// 主窗口注册表：给需要「可靠父窗口」的原生调用（保存/打开对话框等）一个确定的主窗口引用。
//
// 主窗口和辅助窗口可能同时存在；原生保存对话框只绑定仍存活的主窗口，
// 避免将对话框附到短生命周期窗口。拿不到主窗口时，调用方回退为无父窗口对话框。
import type { BrowserWindow } from "electron";

let mainWindow: BrowserWindow | null = null;

export function setMainWindow(win: BrowserWindow | null): void {
  mainWindow = win && !win.isDestroyed() ? win : null;
}

/** 仍存活的主窗口；已销毁/未登记 → null（调用方据此回退 non-modal）。 */
export function getMainWindow(): BrowserWindow | null {
  return mainWindow && !mainWindow.isDestroyed() ? mainWindow : null;
}
