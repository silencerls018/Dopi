import { ipcMain } from 'electron';
import { configureAntigravityAgent, getAntigravityAgentStatus, openAntigravitySignIn,
  refreshAntigravityAgentModels, setAntigravityAgentEnabled } from './service';

export function registerAntigravityAgentIpc() {
  ipcMain.handle('oxlyc:antigravity-agent:status', (_event, force: unknown) => getAntigravityAgentStatus({}, force === true));
  ipcMain.handle('oxlyc:antigravity-agent:models', (_event, force: unknown) => refreshAntigravityAgentModels(force === true));
  ipcMain.handle('oxlyc:antigravity-agent:set-enabled', (_event, input: unknown) => setAntigravityAgentEnabled((input as { enabled?: unknown })?.enabled === true));
  ipcMain.handle('oxlyc:antigravity-agent:configure', async (_event, input: unknown) => {
    const patch = input as { model?: unknown; reasoningEffort?: unknown } | null;
    if ((!patch || (patch.model === undefined && patch.reasoningEffort === undefined))
      || (patch.model !== undefined && typeof patch.model !== 'string')
      || (patch.reasoningEffort !== undefined && typeof patch.reasoningEffort !== 'string')) return { ok: false, error: '模型或推理强度设置无效。' };
    return { ...await configureAntigravityAgent({ ...(typeof patch.model === 'string' ? { model: patch.model } : {}),
      ...(typeof patch.reasoningEffort === 'string' ? { reasoningEffort: patch.reasoningEffort } : {}) }), status: await getAntigravityAgentStatus({}, false, true) };
  });
  ipcMain.handle('oxlyc:antigravity-agent:login', async () => ({ ...await openAntigravitySignIn(), status: await getAntigravityAgentStatus() }));
}
