import type { BrowserWindow } from "electron";
import { installWindowCloseConfirmation } from "./windowCloseConfirmation";
import { installInterfaceScale } from "./window/interfaceScale";
import { installWindowZoomShortcuts } from "./windowZoomShortcuts";
import { installTextEditMenu } from "./window/textEditMenu";

/** 主窗口输入/关闭行为集中安装，避免 main.ts 继续膨胀。 */
export function installMainWindowInteractions(window: BrowserWindow): void {
  installInterfaceScale(window);
  installWindowZoomShortcuts(window.webContents);
  installTextEditMenu(window);
  // 自动化里无人处理关闭确认框；E2E 窗口必须能正常退出，避免残留进程。
  if (process.env.OXLYC_E2E !== "1") installWindowCloseConfirmation(window);
}
