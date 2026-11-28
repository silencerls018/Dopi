// 「我的提示词库」IPC：用户级 CRUD（跨项目）+ 提示词优化使用的文本大脑。
import { ipcMain } from "electron";
import { savePromptCover } from './promptCoverStorage';
import type { UserPromptInput } from "./userPromptStore";
import { addUserPrompt, deleteUserPrompt, listUserPrompts, updateUserPrompt } from "./userPromptStore";
import { syncRemotePrompts } from './remotePromptSync';
import { currentPromptSyncTarget, savePromptSyncRemote, validatePromptSyncRemote } from './promptSyncTarget';
import { hasPromptGit, installPromptGit } from './promptSyncGitSetup';
import { loginPromptSync, logoutPromptSync, promptSyncAccountStatus } from './promptSyncAccount';
import type { PromptSyncSetupAction, PromptSyncSetupResult } from '../shared/promptSyncSetup';

export function registerPromptLibraryIpc(): void {
  ipcMain.handle('oxlyc:prompt-library:sync-qr', async (event, action: import('../shared/promptSyncSetup').PromptQrAction) => {
    try {
      const { promptSyncQr } = await import('./promptSyncQr');
      return await promptSyncQr(event.sender, action);
    } catch (error) { return { ok: false, error: error instanceof Error ? error.message : 'CNB 扫码登录失败。' }; }
  });
  ipcMain.handle('oxlyc:prompt-library:sync-setup', async (_event, action: PromptSyncSetupAction): Promise<PromptSyncSetupResult> => {
    try {
      const remote = validatePromptSyncRemote(action.remote);
      let downloadOpened = false;
      switch (action.kind) {
        case 'install': downloadOpened = !await installPromptGit(); break;
        case 'login': await loginPromptSync(remote, action.username, action.token); break;
        case 'logout': logoutPromptSync(remote); break;
        case 'status': break;
        default: throw new Error('未知的仓库设置操作。');
      }
      return { ok: true, status: { gitInstalled: await hasPromptGit(), ...promptSyncAccountStatus(remote), downloadOpened } };
    } catch (error) { return { ok: false, error: error instanceof Error ? error.message : '仓库设置失败。' }; }
  });
  ipcMain.handle('oxlyc:prompt-library:sync', async (event, remote?: string) => {
    try {
      if (remote !== undefined) savePromptSyncRemote(remote);
      return { ok: true, ...await syncRemotePrompts(progress => {
        if (!event.sender.isDestroyed()) event.sender.send('oxlyc:prompt-library:sync-progress', progress);
      }) };
    }
    catch (error) { return { ok: false, error: error instanceof Error ? error.message : String(error) }; }
  });
  ipcMain.handle('oxlyc:prompt-library:sync-target', () => {
    try { return { ok: true, target: currentPromptSyncTarget() }; }
    catch (error) { return { ok: false, error: error instanceof Error ? error.message : String(error) }; }
  });
  ipcMain.handle('oxlyc:prompt-library:sync-target-set', (_event, remote: string) => {
    try { return { ok: true, target: savePromptSyncRemote(remote) }; }
    catch (error) { return { ok: false, error: error instanceof Error ? error.message : String(error) }; }
  });
  ipcMain.handle('oxlyc:prompt-library:upload-cover', (_event, input) => savePromptCover(input));
  // —— 我的库(用户级) ——
  ipcMain.handle("oxlyc:prompt-library:user-list", async () => {
    try {
      return { ok: true, prompts: listUserPrompts() };
    } catch (error) {
      return { ok: false, prompts: [], error: error instanceof Error ? error.message : String(error) };
    }
  });

  ipcMain.handle("oxlyc:prompt-library:user-add", async (_e, input: UserPromptInput) => {
    try {
      addUserPrompt(input);
      return { ok: true, prompts: listUserPrompts() };
    } catch (error) {
      return { ok: false, prompts: listUserPrompts(), error: error instanceof Error ? error.message : String(error) };
    }
  });

  ipcMain.handle("oxlyc:prompt-library:user-update", async (_e, payload: { id: string; patch: Partial<UserPromptInput> }) => {
    try {
      return { ok: true, prompts: updateUserPrompt(payload.id, payload.patch) };
    } catch (error) {
      return { ok: false, prompts: listUserPrompts(), error: error instanceof Error ? error.message : String(error) };
    }
  });

  ipcMain.handle("oxlyc:prompt-library:user-delete", async (_e, payload: { id: string }) => {
    try {
      return { ok: true, prompts: deleteUserPrompt(payload.id) };
    } catch (error) {
      return { ok: false, prompts: listUserPrompts(), error: error instanceof Error ? error.message : String(error) };
    }
  });

  // 节点提示词优化用的文本大脑(vendor/modelKey,不含 apiKey)——渲染层据此走现成文本流式管线。
  ipcMain.handle("oxlyc:prompt-library:text-brain", async () => {
    const { resolveTextBrainKeys } = await import("../ai/agentChatV2");
    const brain = resolveTextBrainKeys();
    return { ok: Boolean(brain), brain };
  });
}
