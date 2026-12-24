import path from "node:path";
import { dialog, ipcMain } from "electron";
import { afterEach, expect, it, vi } from "vitest";
import * as repository from "../projects/repository";
import * as paths from "../runtimePaths";
import { createProjectWorkspaceIpc } from "./projectWorkspaceIpc";

afterEach(() => vi.restoreAllMocks());

function register() {
  const sync = vi.spyOn(ipcMain, "on");
  const asyncCalls = vi.spyOn(ipcMain, "handle");
  const ipc = createProjectWorkspaceIpc();
  ipc.registerProjects();
  ipc.registerWorkspace();
  return {
    sync(channel: string, ...args: unknown[]) {
      const event = {} as Electron.IpcMainEvent;
      const listener = sync.mock.calls.find(([key]) => key === channel)![1];
      listener(event, ...args);
      return event.returnValue;
    },
    async invoke(channel: string, ...args: unknown[]) {
      const handler = asyncCalls.mock.calls.find(([key]) => key === channel)![1];
      return handler({} as Electron.IpcMainInvokeEvent, ...args);
    },
  };
}

it("shares a one-use parent selection with project creation without authorizing the parent as a workspace", async () => {
  const parentPath = path.resolve("chosen-parent");
  const project = { id: "child" } as ReturnType<typeof repository.createProject>;
  const create = vi.spyOn(repository, "createProject").mockReturnValue(project);
  vi.spyOn(paths, "getProjectsRoot").mockReturnValue(path.resolve("default-parent"));
  vi.spyOn(dialog, "showOpenDialog").mockResolvedValue({ canceled: false, filePaths: [parentPath] });
  const ipc = register();
  const request = { name: "child", parentPath };
  expect(ipc.sync("oxlyc:projects:create", request)).toMatchObject({ ok: false });
  await ipc.invoke("oxlyc:workspace:select-folder", "project-parent");
  await expect(ipc.invoke("oxlyc:workspace:open-folder", { rootPath: parentPath })).rejects.toThrow(/native picker/);
  expect(ipc.sync("oxlyc:projects:create", request)).toEqual({ ok: true, value: project });
  expect(ipc.sync("oxlyc:projects:create", request)).toMatchObject({ ok: false });
  expect(create).toHaveBeenCalledExactlyOnceWith(request);
});

it("keeps sync and async saves on the same repository with their original response shapes", async () => {
  const project = { id: "scene" } as ReturnType<typeof repository.saveProject>;
  const save = vi.spyOn(repository, "saveProject").mockReturnValue(project);
  const ipc = register();
  const patch = { name: "edited" };
  expect(ipc.sync("oxlyc:projects:save", project.id, patch)).toEqual({ ok: true, value: project });
  await expect(ipc.invoke("oxlyc:projects:save-async", project.id, patch)).resolves.toEqual(project);
  expect(save.mock.calls).toEqual([[project.id, patch], [project.id, patch]]);
});
