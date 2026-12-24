import { ipcMain } from "electron";
import { registerLibtvMcpIpc } from './libtvMcpIpc';
import { registerLibtvCanvasIpc } from './libtvCanvasIpc';
import { registerUpdreamIpc } from './updreamIpc';
import { registerOiioiiIpc } from './oiioiiIpc';
import { registerTapnowIpc } from './tapnowIpc';
import { registerMediaCliIpc } from './mediaCliIpc';
import { registerCreativeMediaIpc } from './creativeMediaIpc';
import { registerLibtvVideoIpc } from './libtvVideoIpc';

export function registerMediaPlatformIpc(): void {
  // 即梦会员（dreamina CLI）：设备码登录/账户检测/安装（异步，spawn 本地 CLI）。
  ipcMain.handle("oxlyc:dreamina:status", async () => {
    const { dreaminaStatus } = await import("./dreaminaLoginIpc");
    return dreaminaStatus();
  });
  ipcMain.handle("oxlyc:dreamina:login-start", async () => {
    const { dreaminaLoginStart } = await import("./dreaminaLoginIpc");
    return dreaminaLoginStart();
  });
  ipcMain.handle("oxlyc:dreamina:login-poll", async (_event, deviceCode: unknown) => {
    const { dreaminaLoginPoll } = await import("./dreaminaLoginIpc");
    return dreaminaLoginPoll(String(deviceCode || ""));
  });
  ipcMain.handle("oxlyc:dreamina:logout", async () => {
    const { dreaminaLogout } = await import("./dreaminaLoginIpc");
    return dreaminaLogout();
  });
  ipcMain.handle("oxlyc:dreamina:install", async () => {
    const { dreaminaInstall } = await import("./dreaminaLoginIpc");
    return dreaminaInstall();
  });
  registerLibtvMcpIpc();
  registerLibtvCanvasIpc();
  registerUpdreamIpc();
  registerOiioiiIpc();
  registerTapnowIpc();
  registerMediaCliIpc();
  registerCreativeMediaIpc();
  registerLibtvVideoIpc();
  ipcMain.handle('oxlyc:libtv:diagnostics', async () => (await import('./libtvDiagnostics')).libtvDiagnostics());
  // LibTV（Live TV 无线画布）：浏览器回调式登录/状态/登出（本地 libtv CLI，异步 spawn）。
  ipcMain.handle("oxlyc:libtv:status", async () => {
    const { libtvStatus } = await import("./libtvLoginIpc");
    return libtvStatus();
  });
  ipcMain.handle("oxlyc:libtv:sync-models", async (_event, force: unknown) => {
    const { syncLibtvModels } = await import("./libtvModelSync");
    return syncLibtvModels(force === true);
  });
  ipcMain.handle("oxlyc:libtv:install", async () => {
    const { libtvInstall } = await import("./libtvLoginIpc");
    return libtvInstall();
  });
  ipcMain.handle("oxlyc:libtv:login-start", async () => {
    const { libtvLoginStart } = await import("./libtvLoginIpc");
    return libtvLoginStart();
  });
  ipcMain.handle("oxlyc:libtv:logout", async () => {
    const { libtvLogout } = await import("./libtvLoginIpc");
    return libtvLogout();
  });
  // 6home：登录只有账号密码一条路；**连接方式两套**（纯 HTTP / 浏览器驱动），用户自选。
  ipcMain.handle("oxlyc:sixhome:sync-models", async () => {
    const { sixhomeSyncModelsRequest } = await import("./sixhomeLoginIpc");
    return sixhomeSyncModelsRequest();
  });
  ipcMain.handle("oxlyc:sixhome:restore", async () => {
    const { restoreSixhomeConnection } = await import("./sixhomeLoginIpc");
    return restoreSixhomeConnection();
  });
  ipcMain.handle("oxlyc:sixhome:status", async () => {
    const { sixhomeConnectionStatus } = await import("./sixhomeLoginIpc");
    return sixhomeConnectionStatus();
  });
  ipcMain.handle("oxlyc:sixhome:login", async (_event, input: unknown) => {
    const { sixhomeLoginRequest } = await import("./sixhomeLoginIpc");
    const payload = (input || {}) as { username?: unknown; password?: unknown; remember?: unknown };
    return sixhomeLoginRequest({
      username: String(payload.username ?? ""),
      password: String(payload.password ?? ""),
      remember: payload.remember !== false,
    });
  });
  ipcMain.handle("oxlyc:sixhome:logout", async () => {
    const { sixhomeLogoutRequest } = await import("./sixhomeLoginIpc");
    return sixhomeLogoutRequest();
  });
  ipcMain.handle("oxlyc:sixhome:connection-mode", async (_event, mode: unknown) => {
    const { sixhomeSetConnectionModeRequest } = await import("./sixhomeLoginIpc");
    return sixhomeSetConnectionModeRequest(mode);
  });
}
