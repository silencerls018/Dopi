import type { IpcMain } from "electron";

import {
  resolveDepartmentRevisionScope,
  type DepartmentRevisionScopeInput,
} from "./departmentRevisionScope";
import { submitUserCrewRevision, type UserCrewRevisionSubmission } from "./userCrewRevision";

export function registerUserCrewRevisionIpc(
  ipcMain: Pick<IpcMain, "handle">,
  options: {
    ledgerPath: string;
    resolveProjectRoot: (projectId: string) => string | null | undefined;
  },
): void {
  ipcMain.handle("oxlyc:crew-revision:resolve-scope", async (_event, payload: Partial<DepartmentRevisionScopeInput>) => {
    const scene = payload?.currentScene;
    return resolveDepartmentRevisionScope({
      projectId: String(payload?.projectId || "").trim(),
      roleId: String(payload?.roleId || ""),
      userRequest: String(payload?.userRequest || ""),
      currentScene: scene
        ? {
            code: String(scene.code || ""),
            title: String(scene.title || ""),
            heading: String(scene.heading || ""),
          }
        : null,
    });
  });
  ipcMain.handle("oxlyc:crew-revision:submit", async (_event, payload: Partial<UserCrewRevisionSubmission>) => {
    const projectId = String(payload?.projectId || "").trim();
    const projectRoot = options.resolveProjectRoot(projectId);
    return submitUserCrewRevision(
      {
        projectId,
        projectRoot: String(projectRoot || ""),
        originRole: String(payload?.originRole || ""),
        requestId: String(payload?.requestId || ""),
        messageId: String(payload?.messageId || ""),
        sessionId: String(payload?.sessionId || ""),
        userRequest: String(payload?.userRequest || ""),
        departmentProposal: String(payload?.departmentProposal || ""),
        targetTaskId: String(payload?.targetTaskId || "").trim() || undefined,
      },
      { ledgerPath: options.ledgerPath },
    );
  });
}
