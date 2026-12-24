import { ipcMain, shell } from "electron";
import fs from "node:fs";
import path from "node:path";
import { resolveWorkspaceFilePath } from "./workspaceFileIndex";
import { broadcastAssetsUpdated } from "../assets/assetEvents";

type ProjectReader = (projectId: string) => unknown | null;

export function registerWorkspaceFileDeleteIpc({ readProject }: { readProject: ProjectReader }): void {
  ipcMain.handle("oxlyc:workspace:delete-files", async (_event, payload) => {
    const projectId = String((payload as { projectId?: unknown } | null)?.projectId || "").trim();
    const rawRelativePaths = (payload as { relativePaths?: unknown } | null)?.relativePaths;
    const relativePaths = Array.isArray(rawRelativePaths)
      ? [...new Set(rawRelativePaths.map((value) => String(value || "").trim()).filter(Boolean))]
      : [];
    if (!projectId) throw new Error("projectId is required");
    if (!relativePaths.length) return { ok: true, deletedCount: 0, failedCount: 0, failedPaths: [] };

    const project = readProject(projectId) as { lastKnownRootPath?: unknown } | null;
    const rootPath = typeof project?.lastKnownRootPath === "string" ? path.resolve(project.lastKnownRootPath) : "";
    if (!rootPath) throw new Error("Project folder is unavailable");

    let deletedCount = 0;
    const failedPaths: string[] = [];
    for (const relativePath of relativePaths) {
      let absolutePath: string;
      try {
        absolutePath = resolveWorkspaceFilePath(rootPath, relativePath);
        const stat = fs.statSync(absolutePath);
        if (!stat.isFile()) throw new Error("Only files can be deleted");
        await shell.trashItem(absolutePath);
        deletedCount += 1;
      } catch {
        failedPaths.push(relativePath);
        continue;
      }
      // The media is already in the recycle bin. Sidecar cleanup must never
      // cause the renderer to restore references to a missing file.
      try {
        const metaPath = `${absolutePath}.meta`;
        if (fs.existsSync(metaPath)) {
          await shell.trashItem(metaPath).catch(() => fs.rmSync(metaPath, { force: true }));
        }
      } catch (error) {
        console.warn("Could not clean up recycled asset metadata", error);
      }
    }

    if (deletedCount) broadcastAssetsUpdated(projectId);
    return { ok: failedPaths.length === 0, deletedCount, failedCount: failedPaths.length, failedPaths };
  });
}
