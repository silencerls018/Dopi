import { dialog, ipcMain, shell } from "electron";
import path from "node:path";
import { registerSyncIpc } from "../syncIpc";
import { desktopT } from "../i18n";
import {
  createProject,
  deleteProject,
  diagnoseProject,
  listProjects,
  listProjectsAsync,
  projectDirById,
  resolveProjectRelativePath,
  readProject,
  recoverProject,
  saveProject,
} from "../projects/repository";
import { deleteProjectWithCleanup } from "../projects/projectDeletion";
import { resetProjectTaskHistory } from '../projects/projectTaskReset';
import { invalidateAgentWorkStatusCache } from '../kanban/agentWorkStatusIpc';
import { registerProjectRenameIpc } from "../projects/projectRenameIpc";
import { openWorkspaceFolder, selectWorkspaceFolder } from "./workspaceIpc";
import { getProjectsRoot } from "../runtimePaths";
import { openProjectFolderPath, registerProjectArchiveIpc } from "./projectArchiveIpc";
import { findExtractedProjectFolder } from "./projectTransfer";
import { resolveWorkspaceFilePath } from "./workspaceFileIndex";
import { listWorkspaceFilesForProject } from "./workspaceFileScan";
import { registerWorkspaceFileDeleteIpc } from "./workspaceFileDelete";
import { handleAssistantFile } from './assistantFile';
import { handlePendingFile } from '../capabilityCore/workspace/pendingFiles';
import { withProjectOperation } from '../projects/projectResetGuard';
import { projectIdFromUrl } from '../ai/canvasProjectWindow';
import { activateSceneFolder, deleteSceneFolder, ensureSceneFolder, renameSceneFolder } from "./sceneFolder";

// Keep both registrations scoped to the same dialog selections, never shared across sessions.
export function createProjectWorkspaceIpc() {
  const selectedWorkspaceRoots = new Set<string>();
  // A parent selected for a new child must never authorize opening the parent as a workspace.
  let selectedProjectParent: string | undefined;

  function registerProjects() {
    registerSyncIpc("oxlyc:projects:list", listProjects);
    ipcMain.handle('oxlyc:projects:reset-task-history', async (_event, projectId: unknown) => {
      const result = await resetProjectTaskHistory(String(projectId || ''));
      invalidateAgentWorkStatusCache();
      return result;
    });
    ipcMain.handle("oxlyc:projects:list-async", () => listProjectsAsync());
    registerSyncIpc("oxlyc:projects:create", (record: unknown) => {
      if (record && typeof record === "object" && typeof (record as { rootPath?: unknown }).rootPath === "string") {
        throw new Error("Use oxlyc:workspace:open-folder to create or open folder-backed projects");
      }
      const parent = (record as { parentPath?: unknown } | null)?.parentPath;
      if (parent !== undefined && (typeof parent !== 'string' || (parent !== getProjectsRoot() && parent !== selectedProjectParent))) {
        throw new Error('请先在目录选择器中选择项目位置');
      }
      const project = createProject(record);
      if (parent !== undefined) selectedProjectParent = undefined;
      return project;
    });
    registerSyncIpc("oxlyc:projects:read", readProject);
    registerProjectRenameIpc();
    ipcMain.handle("oxlyc:projects:read-async", (_event, projectId: unknown) => readProject(String(projectId || "")));
    ipcMain.handle("oxlyc:projects:diagnose", (_event, projectId: unknown) => diagnoseProject(String(projectId || "")));
    ipcMain.handle("oxlyc:projects:recover", (_event, projectId: unknown) => recoverProject(String(projectId || "")));
    registerSyncIpc("oxlyc:projects:save", saveProject);
    ipcMain.handle("oxlyc:projects:save-async", (_event, projectId: unknown, record: unknown) =>
      saveProject(String(projectId || ""), record),
    );
    registerSyncIpc("oxlyc:projects:delete", deleteProject);
    ipcMain.handle("oxlyc:projects:delete-async", (_event, projectId: unknown) =>
      deleteProjectWithCleanup(String(projectId || "")),
    );
  }

  function registerWorkspace() {
    registerProjectArchiveIpc();
    ipcMain.handle("oxlyc:workspace:select-folder", async (_event, purpose?: unknown) => {
      const selection = await selectWorkspaceFolder(
        { showOpenDialog: (options) => dialog.showOpenDialog(options) },
        purpose === 'project-parent' ? { projectParentDefault: getProjectsRoot() } : {},
      );
      if (!selection.canceled && !('rejected' in selection)) {
        if (purpose === 'project-parent') selectedProjectParent = selection.rootPath;
        else selectedWorkspaceRoots.add(selection.rootPath);
      }
      return selection;
    });
    ipcMain.handle("oxlyc:workspace:open-folder", (_event, payload) =>
      openWorkspaceFolder(payload, {
        createProject,
        findProjectFolder: findExtractedProjectFolder,
        openProjectFolder: openProjectFolderPath,
        selectedRootPaths: selectedWorkspaceRoots,
        confirmInitialize: async (rootPath) => {
          const result = await dialog.showMessageBox({
            type: "question",
            buttons: [desktopT("common.cancel"), desktopT("common.initialize")],
            defaultId: 1,
            cancelId: 0,
            message: desktopT("workspace.initializeTitle"),
            detail: desktopT("workspace.initializeDetail", { path: rootPath }),
          });
          return result.response === 1;
        },
      }),
    );
    ipcMain.handle("oxlyc:workspace:list-files", (_event, payload) =>
      listWorkspaceFilesForProject(payload, projectDirById));
    ipcMain.handle("oxlyc:workspace:reveal-file", (_event, payload) => {
      const projectId = String((payload as { projectId?: unknown } | null)?.projectId || "").trim();
      const relativePath = String((payload as { relativePath?: unknown } | null)?.relativePath || "").trim();
      if (!projectId) throw new Error("projectId is required");
      const project = readProject(projectId) as { lastKnownRootPath?: unknown } | null;
      const rootPath = typeof project?.lastKnownRootPath === "string" ? path.resolve(project.lastKnownRootPath) : "";
      if (!rootPath) throw new Error("Project folder is unavailable");
      const absolutePath = resolveWorkspaceFilePath(rootPath, relativePath);
      shell.showItemInFolder(absolutePath);
      return { ok: true };
    });
    registerWorkspaceFileDeleteIpc({ readProject });
    ipcMain.handle('oxlyc:workspace:pending-assistant-file', (event, payload) => {
      const projectId = payload?.projectId;
      const inProject = () => !!projectId && !!event.senderFrame && !event.senderFrame.parent &&
        !event.sender.isDestroyed() && projectIdFromUrl(event.sender.getURL()) === projectId;
      if (!inProject()) return { status: 'expired' };
      return withProjectOperation(projectId, async () => inProject()
        ? handlePendingFile(payload, projectDirById(projectId)) : { status: 'expired' });
    });
    ipcMain.handle('oxlyc:workspace:assistant-file', (event, payload) => {
      if (payload?.action === 'preview' && (event.senderFrame?.parent || projectIdFromUrl(event.sender.getURL()) !== payload.projectId)) {
        throw new Error('请在图片所属的项目中预览。');
      }
      return handleAssistantFile(payload, projectDirById, shell, resolveProjectRelativePath);
    });
    ipcMain.handle("oxlyc:workspace:reveal-project-folder", (_event, payload) => {
      const projectId = String((payload as { projectId?: unknown } | null)?.projectId || "").trim();
      if (!projectId) throw new Error("projectId is required");
      const project = readProject(projectId) as { lastKnownRootPath?: unknown } | null;
      const rootPath = typeof project?.lastKnownRootPath === "string" ? path.resolve(project.lastKnownRootPath) : "";
      if (!rootPath) throw new Error("Project folder is unavailable");
      void shell.openPath(rootPath);
      return { ok: true };
    });
    ipcMain.handle("oxlyc:workspace:scene-folder-ensure", (_event, payload) => {
      const raw = payload as { projectId?: unknown; name?: unknown } | null;
      return { ok: true, ...ensureSceneFolder(String(raw?.projectId || ''), raw?.name) };
    });
    ipcMain.handle("oxlyc:workspace:scene-folder-activate", (_event, payload) => {
      const raw = payload as { projectId?: unknown; name?: unknown } | null;
      return { ok: true, ...activateSceneFolder(String(raw?.projectId || ''), raw?.name) };
    });
    ipcMain.handle("oxlyc:workspace:scene-folder-reveal", async (_event, payload) => {
      const raw = payload as { projectId?: unknown; name?: unknown } | null;
      const info = ensureSceneFolder(String(raw?.projectId || ''), raw?.name);
      const error = await shell.openPath(info.absolutePath);
      if (error) throw new Error(error);
      return { ok: true, ...info };
    });
    ipcMain.handle("oxlyc:workspace:scene-folder-rename", (_event, payload) => {
      const raw = payload as { projectId?: unknown; oldName?: unknown; newName?: unknown } | null;
      return { ok: true, ...renameSceneFolder(String(raw?.projectId || ''), raw?.oldName, raw?.newName) };
    });
    ipcMain.handle("oxlyc:workspace:scene-folder-delete", (_event, payload) => {
      const raw = payload as { projectId?: unknown; name?: unknown } | null;
      return { ok: true, ...deleteSceneFolder(String(raw?.projectId || ''), raw?.name) };
    });
  }

  return { registerProjects, registerWorkspace };
}
