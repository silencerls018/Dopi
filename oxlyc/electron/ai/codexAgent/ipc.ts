import { ipcMain } from 'electron';
import { startCodexSignIn } from '../../roles/codexLogin';
import { configureCodexAgent, getCodexAgentStatus, refreshCodexAgentModels, discoverCodexAgentEntry, setCodexAgentEnabled } from './service';

export function registerCodexAgentIpc() {
  ipcMain.handle('oxlyc:codex-agent:status', (_event, force: unknown) => getCodexAgentStatus({}, force === true));
  ipcMain.handle('oxlyc:codex-agent:models', (_event, force: unknown) => refreshCodexAgentModels(force === true));
  ipcMain.handle('oxlyc:codex-agent:set-enabled', (_event, input: unknown) => setCodexAgentEnabled((input as { enabled?: unknown })?.enabled === true));
  ipcMain.handle('oxlyc:codex-agent:configure', async (_event, input: unknown) => {
    const patch = input as { model?: unknown; reasoningEffort?: unknown } | null;
    if ((!patch || (patch.model === undefined && patch.reasoningEffort === undefined))
      || (patch.model !== undefined && typeof patch.model !== 'string')
      || (patch.reasoningEffort !== undefined && typeof patch.reasoningEffort !== 'string')) return { ok: false, error: '模型或推理强度设置无效。' };
    return { ...await configureCodexAgent({ ...(typeof patch.model === 'string' ? { model: patch.model } : {}),
      ...(typeof patch.reasoningEffort === 'string' ? { reasoningEffort: patch.reasoningEffort } : {}) }), status: await getCodexAgentStatus({}, false, true) };
  });
  ipcMain.handle('oxlyc:codex-agent:login', async () => {
    try { if (!await discoverCodexAgentEntry()) return { ok: false, error: '未检测到 Codex CLI，请先安装并登录后刷新检测。' }; return { ...await startCodexSignIn(), status: await getCodexAgentStatus({}, true) }; }
    catch (error) { return { ok: false, error: error instanceof Error ? error.message : String(error) }; }
  });
}
