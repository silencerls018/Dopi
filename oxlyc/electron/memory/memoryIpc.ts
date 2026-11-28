// 记忆卡 IPC(harness S9):get=增量提炼+读;update=pin/纠正;remove=删+墓碑;add=用户软偏好转正。
import { ipcMain } from "electron";
import {
  addUserMemoryFact,
  getProjectMemory,
  removeMemoryFact,
  updateMemoryFact,
  type MemoryFactKind,
} from "./projectMemory";
import { addRoleKnowledge, getRoleKnowledge, removeRoleKnowledge, updateRoleKnowledge } from "./roleKnowledge";

export function registerMemoryIpc(): void {
  ipcMain.handle("oxlyc:memory:get", async (_event, payload: { projectId?: string }) => {
    const projectId = String(payload?.projectId || "");
    if (!projectId) return { ok: false, facts: [] };
    const memory = getProjectMemory(projectId);
    return { ok: true, facts: memory.facts, lastDistilledSeq: memory.lastDistilledSeq };
  });

  ipcMain.handle(
    "oxlyc:memory:update",
    async (_event, payload: { projectId?: string; factId?: string; patch?: { text?: string; pinned?: boolean } }) => {
      const projectId = String(payload?.projectId || "");
      const factId = String(payload?.factId || "");
      if (!projectId || !factId) return { ok: false, facts: [] };
      const memory = updateMemoryFact(projectId, factId, payload?.patch || {});
      return { ok: true, facts: memory.facts };
    },
  );

  ipcMain.handle("oxlyc:memory:add", async (_event, payload: { projectId?: string; text?: string; kind?: string }) => {
    const projectId = String(payload?.projectId || "");
    const text = String(payload?.text || "");
    if (!projectId || !text.trim()) return { ok: false, facts: [] };
    const memory = addUserMemoryFact(projectId, text, (payload?.kind as MemoryFactKind) || "preference");
    return { ok: true, facts: memory.facts };
  });

  ipcMain.handle("oxlyc:memory:remove", async (_event, payload: { projectId?: string; factId?: string }) => {
    const projectId = String(payload?.projectId || "");
    const factId = String(payload?.factId || "");
    if (!projectId || !factId) return { ok: false, facts: [] };
    const memory = removeMemoryFact(projectId, factId);
    return { ok: true, facts: memory.facts };
  });

  ipcMain.handle("oxlyc:role-knowledge:get", async (_event, payload: { projectId?: string; roleId?: string }) => {
    const projectId = String(payload?.projectId || "");
    const roleId = String(payload?.roleId || "");
    if (!projectId || !roleId) return { ok: false, entries: [] };
    return { ok: true, entries: getRoleKnowledge(projectId, roleId) };
  });

  ipcMain.handle(
    "oxlyc:role-knowledge:add",
    async (_event, payload: { projectId?: string; roleId?: string; text?: string }) => {
      const projectId = String(payload?.projectId || "");
      const roleId = String(payload?.roleId || "");
      const text = String(payload?.text || "");
      if (!projectId || !roleId || !text.trim()) return { ok: false, entries: [] };
      return { ok: true, entries: addRoleKnowledge(projectId, roleId, text) };
    },
  );

  ipcMain.handle(
    "oxlyc:role-knowledge:update",
    async (
      _event,
      payload: { projectId?: string; roleId?: string; entryId?: string; patch?: { text?: string; pinned?: boolean } },
    ) => {
      const projectId = String(payload?.projectId || "");
      const roleId = String(payload?.roleId || "");
      const entryId = String(payload?.entryId || "");
      if (!projectId || !roleId || !entryId) return { ok: false, entries: [] };
      return { ok: true, entries: updateRoleKnowledge(projectId, roleId, entryId, payload?.patch || {}) };
    },
  );

  ipcMain.handle(
    "oxlyc:role-knowledge:remove",
    async (_event, payload: { projectId?: string; roleId?: string; entryId?: string }) => {
      const projectId = String(payload?.projectId || "");
      const roleId = String(payload?.roleId || "");
      const entryId = String(payload?.entryId || "");
      if (!projectId || !roleId || !entryId) return { ok: false, entries: [] };
      return { ok: true, entries: removeRoleKnowledge(projectId, roleId, entryId) };
    },
  );
}
