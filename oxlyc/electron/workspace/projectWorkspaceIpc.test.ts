import path from "node:path";
import { dialog, ipcMain, ipcRenderer } from "electron";
import { afterEach, expect, it, vi } from "vitest";
import { assistantSessionKey } from "../../src/workbench/ai/assistantRoles";
import { clearPendingFiles, retainPendingFile } from "../capabilityCore/workspace/pendingFiles";
import { withProjectFolderMove, withProjectReset } from "../projects/projectResetGuard";
import * as repository from "../projects/repository";
import * as paths from "../runtimePaths";
import { workspaceBridge } from "./preloadBridge";
import { createProjectWorkspaceIpc } from "./projectWorkspaceIpc";

afterEach(() => vi.restoreAllMocks());

function register(senderEvent = {} as Electron.IpcMainInvokeEvent) {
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
      return handler(senderEvent, ...args);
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

it("checks the project window again before saving a Hermes draft and returns one receipt through preload", async () => {
  const projectId = "项目 1", canvasId = "scene", threadId = "对话:A 3";
  const session = assistantSessionKey({ projectId, area: "generation", roleId: "hermes", threadId });
  const root = path.resolve("draft-project");
  vi.spyOn(repository, "projectDirById").mockReturnValue(root);
  let url = "file:///app/index.html#/studio?projectId=" + encodeURIComponent(projectId);
  const frame = { parent: null as object | null };
  const sender = { getURL: () => url, isDestroyed: () => false };
  const ipc = register({ senderFrame: frame, sender } as unknown as Electron.IpcMainInvokeEvent);
  vi.spyOn(ipcRenderer, "invoke").mockImplementation(ipc.invoke);

  const saved = { status: "saved" as const, fileName: "提示词 (2).md", bytes: 128 };
  const write = vi.fn(() => saved);
  const file = retainPendingFile({ projectId, canvasId, threadId: session.split(":")[5], agent: "hermes" },
    root, "提示词.md", saved.bytes, write);
  const save = { projectId, canvasId, threadId, id: file.id, fileName: file.fileName, action: "save" };
  const check = { ...save, action: "check" };
  const invoke = workspaceBridge.pendingAssistantFile;
  try {
    expect(await invoke(check)).toEqual({ status: "pending" });
    frame.parent = {};
    expect(await invoke(save)).toEqual({ status: "expired" });
    frame.parent = null;
    await withProjectReset(projectId, async () => {
      await expect(invoke(save)).rejects.toThrow(/正在清空记录/);
    });
    let waiting: Promise<unknown> | undefined;
    await withProjectFolderMove(projectId, async () => {
      waiting = invoke(save);
      url = "file:///app/index.html#/studio?projectId=another";
    });
    expect(await waiting).toEqual({ status: "expired" });
    expect(write).not.toHaveBeenCalled();

    url = "http://localhost/studio?projectId=" + encodeURIComponent(projectId);
    expect(await Promise.all([invoke(save), invoke(save)])).toEqual([saved, saved]);
    expect(await invoke(check)).toEqual(saved);
    expect(write).toHaveBeenCalledTimes(1);
  } finally {
    clearPendingFiles(projectId);
  }
  expect(await invoke(check)).toEqual({ status: "expired" });
});
