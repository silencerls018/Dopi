import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("electron", () => ({ app: { getPath: () => os.tmpdir(), getAppPath: () => process.cwd() } }));
const { stopWorkers, removeBoard } = vi.hoisted(() => ({
  stopWorkers: vi.fn(() => 0),
  removeBoard: vi.fn(() => true),
}));
vi.mock("../kanban/projectBoard", () => ({
  stopProjectBoardWorkers: stopWorkers,
  removeProjectBoard: removeBoard,
}));
vi.mock("../ai/hermes/agentChatIpc", () => ({
  listActiveAgentWork: () => [],
  stopActiveAgentWork: () => 0,
}));

import { createProject, deleteProject, listProjects, projectDirById, readProject, resetEmptyDraftGcGuard } from "./repository";
import { deleteProjectWithCleanup } from "./projectDeletion";
import { resetWorkspaceDiscovery } from "../workspace/workspaceDiscovery";
import { findRecentWorkspace } from "../workspace/workspaceRegistry";

function snapshotFiles(root: string): Map<string, Buffer> {
  const result = new Map<string, Buffer>();
  for (const relative of fs.readdirSync(root, { recursive: true })) {
    const file = path.join(root, String(relative));
    if (fs.statSync(file).isFile()) result.set(file, fs.readFileSync(file));
  }
  return result;
}

function expectFilesUnchanged(files: Map<string, Buffer>): void {
  for (const [file, contents] of files) expect(fs.readFileSync(file), file).toEqual(contents);
}

describe("project deletion output preservation", () => {
  let projectsRoot = "";
  let settingsRoot = "";
  let prevProjects: string | undefined;
  let prevSettings: string | undefined;

  beforeEach(() => {
    prevProjects = process.env.OXLYC_PROJECTS_DIR;
    prevSettings = process.env.OXLYC_SETTINGS_DIR;
    projectsRoot = fs.mkdtempSync(path.join(os.tmpdir(), "oxlyc-delete-projects-"));
    settingsRoot = fs.mkdtempSync(path.join(os.tmpdir(), "oxlyc-delete-settings-"));
    process.env.OXLYC_PROJECTS_DIR = projectsRoot;
    process.env.OXLYC_SETTINGS_DIR = settingsRoot;
    stopWorkers.mockClear();
    removeBoard.mockClear();
    resetEmptyDraftGcGuard();
    resetWorkspaceDiscovery();
  });

  afterEach(() => {
    vi.restoreAllMocks();
    if (prevProjects === undefined) delete process.env.OXLYC_PROJECTS_DIR;
    else process.env.OXLYC_PROJECTS_DIR = prevProjects;
    if (prevSettings === undefined) delete process.env.OXLYC_SETTINGS_DIR;
    else process.env.OXLYC_SETTINGS_DIR = prevSettings;
    fs.rmSync(projectsRoot, { recursive: true, force: true });
    fs.rmSync(settingsRoot, { recursive: true, force: true });
  });

  it("stops work, removes the Board and retains every original file, including all media types and unclassified outputs", async () => {
    const project = createProject({
      name: "雨夜",
      payload: {
        generationCanvas: {
          nodes: [{ title: "旁白", contentJson: { type: "doc", content: [{ type: "paragraph", content: [{ type: "text", text: "等待。" }] }] } }],
        },
      },
    });
    const projectDir = projectDirById(project.id)!;
    const oldGenerated = path.join(projectDir, "assets", "generated", "2026-08-23");
    fs.mkdirSync(oldGenerated, { recursive: true });
    fs.writeFileSync(path.join(oldGenerated, "frame.png"), "image");
    fs.writeFileSync(path.join(oldGenerated, "clip.mp4"), "video");
    fs.writeFileSync(path.join(oldGenerated, "set.glb"), "model");
    fs.writeFileSync(path.join(oldGenerated, "voice.wav"), "generated-audio");
    const sceneImages = path.join(projectDir, '1-1', 'images');
    fs.mkdirSync(sceneImages, { recursive: true });
    fs.writeFileSync(path.join(projectDir, '1-1', '.oxlyc-scene.json'), JSON.stringify({ name: '1-1' }));
    fs.writeFileSync(path.join(sceneImages, 'scene-frame.png'), 'scene-image');
    fs.writeFileSync(path.join(sceneImages, 'scene-clip.mp4'), 'scene-video');
    const imported = path.join(projectDir, 'assets', 'imported');
    fs.mkdirSync(imported, { recursive: true });
    fs.writeFileSync(path.join(imported, 'imported.png'), 'imported-image');
    fs.writeFileSync(path.join(imported, 'imported.mp4'), 'imported-video');
    fs.writeFileSync(path.join(imported, 'imported.wav'), 'imported-audio');
    fs.writeFileSync(path.join(imported, 'imported.wav.meta.json'), '{"kind":"upload"}');
    const music = path.join(projectDir, '音乐', '收藏音乐');
    fs.mkdirSync(music, { recursive: true });
    fs.writeFileSync(path.join(music, 'favorite.mp3'), 'old-project-music');
    fs.writeFileSync(path.join(projectDir, 'notes.txt'), 'unmanaged-file');
    fs.writeFileSync(path.join(projectDir, 'exports', 'final.mp4'), 'exported-video');
    fs.mkdirSync(path.join(projectDir, '.oxlyc', 'native-media'), { recursive: true });
    fs.writeFileSync(path.join(projectDir, '.oxlyc', 'native-media', 'output.unknown'), 'bot-output');
    const originalFiles = snapshotFiles(projectDir);

    const result = await deleteProjectWithCleanup(project.id);

    expect(result.deleted).toBe(false);
    expect(result.preservedPath).toBe(projectDir);
    expectFilesUnchanged(originalFiles);
    expect(stopWorkers).toHaveBeenCalledWith(project.id);
    expect(removeBoard).toHaveBeenCalledWith(project.id);
    resetWorkspaceDiscovery();
    resetEmptyDraftGcGuard();
    expect(listProjects().some(p => p.id === project.id)).toBe(false);
    expectFilesUnchanged(originalFiles);
    // Explicitly opening the retained folder restores the same canvas and ID.
    const reopened = createProject({ rootPath: projectDir });
    expect(reopened.id).toBe(project.id);
    expect(readProject(reopened.id)?.payload).toEqual(project.payload);
    expect(fs.readFileSync(path.join(imported, 'imported.wav'), 'utf8')).toBe('imported-audio');
  });

  it("only detaches an external project and leaves all of its files untouched", async () => {
    const externalRoot = path.join(os.tmpdir(), `oxlyc-external-${Date.now()}`);
    fs.mkdirSync(externalRoot, { recursive: true });
    fs.writeFileSync(path.join(externalRoot, "keep.txt"), "keep");
    try {
      const project = createProject({ name: "外部", rootPath: externalRoot });
      const result = await deleteProjectWithCleanup(project.id);
      expect(result.deleted).toBe(false);
      expect(result.preservedPath).toBe(externalRoot);
      expect(fs.readFileSync(path.join(externalRoot, "keep.txt"), "utf8")).toBe("keep");
    } finally {
      fs.rmSync(externalRoot, { recursive: true, force: true });
    }
  });

  it("also keeps all media when the synchronous IPC fallback removes a project", () => {
    const project = createProject({ name: "同步入口" });
    const dir = projectDirById(project.id)!;
    fs.writeFileSync(path.join(dir, 'upload.mp4'), 'keep');
    const files = snapshotFiles(dir);
    expect(deleteProject(project.id)).toEqual({ id: project.id, deleted: false, preservedPath: dir });
    expect(listProjects().some(p => p.id === project.id)).toBe(false);
    expectFilesUnchanged(files);
  });

  it("preserves legacy project files without rediscovering the removed project", () => {
    const dir = path.join(projectsRoot, 'legacy');
    fs.mkdirSync(dir);
    fs.writeFileSync(path.join(dir, 'project.json'), JSON.stringify({ id: 'legacy-fixture', name: 'Legacy', payload: { text: 'keep' } }));
    fs.writeFileSync(path.join(dir, 'media.wav'), 'legacy-audio');
    const files = snapshotFiles(dir);
    expect(deleteProject('legacy-fixture').preservedPath).toBeUndefined();
    expect(fs.existsSync(path.join(dir, '.oxlyc'))).toBe(false);
    resetWorkspaceDiscovery();
    expect(listProjects().some(p => p.id === 'legacy-fixture')).toBe(false);
    expectFilesUnchanged(files);
  });

  it("retains files even when the registered project manifest is corrupt", () => {
    const project = createProject({ name: '损坏项目' });
    const dir = projectDirById(project.id)!;
    fs.writeFileSync(path.join(dir, '.oxlyc', 'project.json'), 'broken-json');
    fs.writeFileSync(path.join(dir, 'keep.png'), 'keep');
    const files = snapshotFiles(dir);
    expect(deleteProject(project.id).preservedPath).toBe(dir);
    expectFilesUnchanged(files);
  });

  it("leaves the library reference intact if the suppression marker cannot be saved", async () => {
    const project = createProject({ name: '保留失败保护' });
    const dir = projectDirById(project.id)!;
    const files = snapshotFiles(dir);
    const write = fs.writeFileSync;
    vi.spyOn(fs, 'writeFileSync').mockImplementation((...args: Parameters<typeof fs.writeFileSync>) => {
      if (String(args[0]) === path.join(dir, '.oxlyc', 'removed-from-library')) throw new Error('fixture: read-only');
      return write(...args);
    });
    await expect(deleteProjectWithCleanup(project.id)).rejects.toThrow('fixture: read-only');
    expect(findRecentWorkspace(settingsRoot, project.id)?.rootPath).toBe(dir);
    expect(removeBoard).not.toHaveBeenCalled();
    expectFilesUnchanged(files);
  });

  it("keeps media even if Board cleanup fails", async () => {
    const project = createProject({ name: '看板失败保护' });
    const dir = projectDirById(project.id)!;
    fs.writeFileSync(path.join(dir, 'keep.mp4'), 'keep');
    const files = snapshotFiles(dir);
    removeBoard.mockImplementationOnce(() => { throw new Error('fixture: Board failure'); });
    await expect(deleteProjectWithCleanup(project.id)).rejects.toThrow('fixture: Board failure');
    expectFilesUnchanged(files);
  });
});
