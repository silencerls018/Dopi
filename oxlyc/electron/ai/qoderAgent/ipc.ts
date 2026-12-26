import { uiText } from '../../i18n/uiText'
// Qoder 文本后端的 IPC（设置页那个开关的后半程）。
//
// 三条通道，语义上都是「用户主动点的」，不自动开：
//  · status     —— 装没装 / 登录没登录 / 开关状态 / 是否在听
//  · set-enabled—— 开或关（内部含 catalog 接入 + Profile 重刷，见 service 头注释）
//  · login      —— 把 Qoder 的登录流程拉起来给用户看
//
// login 不经手任何凭证：oxlyc 只 spawn 官方 `login` 子命令、把退出码翻成人话，
// 登录态由 Qoder 自己写在自己的配置里。
import { dialog, ipcMain } from "electron";
import { spawn } from "node:child_process";

import { buildQoderAgentEnv, resolveQoderAgentEntry, QODER_LOGIN_REQUIRED_MESSAGE } from "./workerLaunch";
import { configureQoderAgent, discoverConfiguredQoderEntry, getQoderAgentStatus, setQoderAgentEnabled } from "./service";

/** 拉起 Qoder 官方登录，等它自己结束；不读、不存它产出的任何凭据。 */
export function runQoderAgentLogin(entry: ReturnType<typeof resolveQoderAgentEntry>): Promise<{ ok: boolean; error?: string }> {
  if (!entry) {
    return Promise.resolve({ ok: false, error: "本机没有找到 Qoder 的无头入口，无法从 Dopi 发起登录。" });
  }
  return new Promise((resolve) => {
    const child = spawn(entry.hostExe, [entry.runtimeScript, "login"].filter(Boolean) as string[], {
      env: buildQoderAgentEnv(entry),
      // 不 hidden：登录要开浏览器/要交互，藏起来用户只会看到「没反应」。
      windowsHide: false,
      stdio: "ignore",
    });
    child.on("error", (error) => resolve({ ok: false, error: error.message }));
    child.on("close", (code) => resolve(code === 0 ? { ok: true } : { ok: false, error: `登录未完成（退出码 ${String(code)}）。${QODER_LOGIN_REQUIRED_MESSAGE}` }));
  });
}

export function registerQoderAgentIpc(): void {
  ipcMain.handle("oxlyc:qoder-agent:status", async (_event, force: unknown) => getQoderAgentStatus(undefined, force === true));
  ipcMain.handle('oxlyc:qoder-agent:configure', async (_event, payload: unknown) => {
    const input = payload as { model?: unknown; executablePath?: unknown; reasoningEffort?: unknown } | null;
    const result = await configureQoderAgent({
      ...(typeof input?.model === 'string' ? { model: input.model } : {}),
      ...(typeof input?.executablePath === 'string' ? { executablePath: input.executablePath } : {}),
      ...(typeof input?.reasoningEffort === 'string' ? { reasoningEffort: input.reasoningEffort } : {}),
    });
    return { ...result, status: await getQoderAgentStatus(undefined, false, true) };
  });
  ipcMain.handle('oxlyc:qoder-agent:choose-executable', async () => {
    const selected = await dialog.showOpenDialog({ title: uiText('selectQoderExeQoderCnExeOrQodercli'),
      properties: ['openFile'], filters: [{ name: 'Qoder', extensions: ['exe'] }] });
    if (selected.canceled || !selected.filePaths[0]) return { ok: true, cancelled: true };
    const result = await configureQoderAgent({ executablePath: selected.filePaths[0] });
    return { ...result, status: await getQoderAgentStatus() };
  });

  ipcMain.handle("oxlyc:qoder-agent:set-enabled", async (_event, payload: unknown) => {
    const enabled = (payload as { enabled?: unknown })?.enabled === true;
    const result = await setQoderAgentEnabled(enabled);
    return result.ok ? { ok: true, status: result.status } : { ok: false, error: result.error, status: await getQoderAgentStatus() };
  });

  ipcMain.handle("oxlyc:qoder-agent:login", async () => {
    try {
      const started = await runQoderAgentLogin(await discoverConfiguredQoderEntry());
      return { ...started, status: await getQoderAgentStatus(undefined, true) };
    } catch (error) { return { ok: false, error: error instanceof Error ? error.message : String(error) }; }
  });
}
