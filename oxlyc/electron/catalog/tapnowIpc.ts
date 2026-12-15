import { ipcMain } from "electron";
import type { TapnowStatus } from "./tapnowContract";
import { tapnowAccount, tapnowCancelLogin, tapnowDisconnect, tapnowLogin } from "./tapnowAuth";
import { checkTapnowVendor, clearTapnowDirectory, syncTapnow, tapnowStatus } from "./tapnowService";

export async function tapnowAction(
  action: "status" | "login" | "cancel" | "refresh" | "disconnect",
  site?: unknown,
): Promise<TapnowStatus> {
  try {
    if (action === "login") {
      if (site !== "media" && site !== "ai") throw new Error("请选择正确的 TapNow 站点。");
      checkTapnowVendor();
      await tapnowLogin(site);
      clearTapnowDirectory();
      return await syncTapnow();
    }
    if (action === "cancel") tapnowCancelLogin();
    if (action === "disconnect") {
      await tapnowDisconnect();
      if (!(await tapnowAccount()).connected) clearTapnowDirectory();
    }
    if (action === "refresh") return await syncTapnow();
    return await tapnowStatus();
  } catch (error) {
    const { connected, site: current, pending } = await tapnowAccount();
    const message =
      error instanceof Error &&
      /TapNow/.test(error.message) &&
      !/https?:|Bearer|token|[a-zA-Z0-9_]{32}/i.test(error.message)
        ? error.message
        : "未能更新 TapNow 连接，请检查网络和设置目录权限后重试。";
    if (!connected)
      try {
        clearTapnowDirectory();
      } catch {
        /* still return the original error */
      }
    return { connected, site: current, pending, error: message };
  }
}

export function registerTapnowIpc() {
  for (const action of ["status", "login", "cancel", "refresh", "disconnect"] as const)
    ipcMain.handle("oxlyc:tapnow:" + action, (_event, site?: unknown) => tapnowAction(action, site));
}
