import { ipcMain } from 'electron';
import { configureDoubaoAgent, getDoubaoAgentStatus, openDoubaoConnection, refreshDoubaoAgentModels, setDoubaoAgentEnabled } from './service';
export function registerDoubaoAgentIpc() {
  ipcMain.handle('oxlyc:doubao-agent:status', (_event, force: unknown) => getDoubaoAgentStatus({}, force === true));
  ipcMain.handle('oxlyc:doubao-agent:models', (_event, force: unknown) => refreshDoubaoAgentModels(force === true));
  ipcMain.handle('oxlyc:doubao-agent:set-enabled', (_event, input: unknown) => setDoubaoAgentEnabled((input as {enabled?: unknown})?.enabled === true));
  ipcMain.handle('oxlyc:doubao-agent:configure', (_event, input: unknown) => {
    const patch = input as {model?: unknown; reasoningEffort?: unknown} | null;
    if (!patch || typeof patch.model !== 'string' || patch.reasoningEffort !== undefined) return { ok: false, error: '豆包模型设置无效。' };
    return configureDoubaoAgent({model:patch.model});
  });
  ipcMain.handle('oxlyc:doubao-agent:login', () => openDoubaoConnection());
}
