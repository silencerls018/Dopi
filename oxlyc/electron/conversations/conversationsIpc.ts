// per-project AI 对话持久化 IPC(harness S1b-3 起;2026-06-14 升 v2 会话历史)。
// conversation 域独立文件 <projectDir>/.oxlyc/conversations.json——不混画布 payload。
// 纯数据层(净化/v1→v2 迁移)在 conversationsStore.ts;本文件只管 fs/ipc。
import fs from "node:fs";
import path from "node:path";
import { ipcMain } from "electron";
import { writeJsonFileAtomic } from "../jsonFile";
import { getWorkspaceRepositoryDeps } from "../runtimePaths";
import { resolveWorkspaceProjectDir } from "../workspace/workspaceRepository";
import { assertProjectNotResetting } from '../projects/projectResetGuard';
import { projectTaskResetAt } from '../projects/projectTaskReset';
import {
  normalizeToV3,
  emptyRoleConversations,
  sanitizeCommittedProposal,
  preserveLegacyCanvasChats,
  type PersistedConversations,
} from "./conversationsStore";

function conversationsPath(projectId: string): string | null {
  const root = resolveWorkspaceProjectDir(projectId, getWorkspaceRepositoryDeps());
  return root ? path.join(root, ".oxlyc", "conversations.json") : null;
}

export function registerConversationsIpc(): void {
  ipcMain.handle("oxlyc:conversations:read", async (_event, payload: { projectId?: string }) => {
    try {
      const filePath = conversationsPath(String(payload?.projectId || ""));
      if (!filePath || !fs.existsSync(filePath)) return { ok: true, conversations: null, resetAt: projectTaskResetAt(String(payload.projectId || '')) };
      const raw = JSON.parse(fs.readFileSync(filePath, "utf8")) as unknown;
      return { ok: true, conversations: normalizeToV3(raw, Date.now()), resetAt: projectTaskResetAt(String(payload.projectId || '')) };
    } catch (error) {
      return { ok: false, error: error instanceof Error ? error.message : String(error) };
    }
  });

  ipcMain.handle(
    "oxlyc:conversations:write",
    async (
      _event,
      payload: { projectId?: string; roles?: unknown; committedProposal?: unknown; resetAt?: number; preserveLegacyCanvas?: boolean },
    ) => {
      try {
        const projectId = String(payload?.projectId || '');
        assertProjectNotResetting(projectId);
        if (Number(payload.resetAt || 0) !== projectTaskResetAt(projectId)) throw new Error('项目记录已清空，已拒绝旧会话回写');
        const filePath = conversationsPath(String(payload?.projectId || ""));
        if (!filePath) return { ok: false, error: "project not found" };
        let value: PersistedConversations = {
          v: 3,
          roles: normalizeToV3({ v: 3, roles: payload?.roles }, Date.now()).roles,
          committedProposal: sanitizeCommittedProposal(payload?.committedProposal),
        };
        if (Object.keys(value.roles).length === 0) value.roles.director = emptyRoleConversations();
        if (payload.preserveLegacyCanvas && fs.existsSync(filePath)) {
          const previous = JSON.parse(fs.readFileSync(filePath, 'utf8'));
          const backup = path.join(path.dirname(filePath), 'conversations.before-canvas-assistant.json');
          if (!fs.existsSync(backup)) fs.copyFileSync(filePath, backup, fs.constants.COPYFILE_EXCL);
          value = preserveLegacyCanvasChats(previous, value);
        }
        writeJsonFileAtomic(filePath, value);
        return { ok: true };
      } catch (error) {
        return { ok: false, error: error instanceof Error ? error.message : String(error) };
      }
    },
  );
}
