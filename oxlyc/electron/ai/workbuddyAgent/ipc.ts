import { uiText } from '../../i18n/uiText'
import { dialog, ipcMain, shell } from 'electron';
import { configureWorkBuddyAgent, discoverConfiguredWorkBuddyEntry, getWorkBuddyAgentStatus, refreshWorkBuddyAgentStatus, setWorkBuddyAgentEnabled } from './service';
import { loginOfficialCodeBuddy } from './officialSdk';
import { describeWorkBuddyFailure } from './workerLaunch';

export function registerWorkBuddyAgentIpc() {
  ipcMain.handle('oxlyc:workbuddy-agent:status', (_event, force: unknown) => force === true ? refreshWorkBuddyAgentStatus() : getWorkBuddyAgentStatus());
  ipcMain.handle('oxlyc:workbuddy-agent:set-enabled', (_event, payload: unknown) =>
    setWorkBuddyAgentEnabled((payload as { enabled?: unknown })?.enabled === true));
  ipcMain.handle('oxlyc:workbuddy-agent:configure', async (_event, payload: unknown) => {
    const input = payload as { model?: unknown; executablePath?: unknown; reasoningEffort?: unknown } | null;
    const result = await configureWorkBuddyAgent({ ...(typeof input?.model === 'string' ? { model: input.model } : {}),
      ...(typeof input?.executablePath === 'string' ? { executablePath: input.executablePath } : {}),
      ...(typeof input?.reasoningEffort === 'string' ? { reasoningEffort: input.reasoningEffort } : {}) });
    return { ...result, status: await getWorkBuddyAgentStatus(false, {}, true) };
  });
  ipcMain.handle('oxlyc:workbuddy-agent:choose-executable', async () => {
    const selected = await dialog.showOpenDialog({ title: uiText('selectTheOfficialCodebuddyCliTheBundledOfficial'), properties: ['openFile'] });
    if (selected.canceled || !selected.filePaths[0]) return { ok: true, cancelled: true };
    const result = await configureWorkBuddyAgent({ executablePath: selected.filePaths[0] });
    return { ...result, status: await getWorkBuddyAgentStatus() };
  });
  ipcMain.handle('oxlyc:workbuddy-agent:login', async () => {
    try {
      const entry = await discoverConfiguredWorkBuddyEntry();
      if (!entry) return { ok: false, error: '未检测到官方 CodeBuddy CLI，请先安装并登录后刷新检测。' };
      await loginOfficialCodeBuddy(entry, url => shell.openExternal(url));
      return { ok: true, status: await refreshWorkBuddyAgentStatus() };
    } catch (error) { return { ok: false, error: describeWorkBuddyFailure(error) }; }
  });
}
