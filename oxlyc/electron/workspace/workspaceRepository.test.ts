import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  createWorkspaceProject,
  deleteWorkspaceProject,
  gcEmptyDraftWorkspaceProjects,
  diagnoseWorkspaceProject,
  listWorkspaceProjects,
  listWorkspaceProjectsAsync,
  readWorkspaceProject,
  recoverWorkspaceProject,
  removeWorkspaceProjectReference,
  resolveWorkspaceProjectDir,
  saveWorkspaceProject,
  type WorkspaceRepositoryDeps,
} from "./workspaceRepository";
import { workspaceProjectBackupFile, workspaceProjectFile, workspaceProjectQuarantineFile } from "./workspacePaths";
import { recentWorkspacesPath } from "./workspaceRegistry";

const tempRoots: string[] = [];

beforeEach(() => {
  vi.useFakeTimers();
  vi.setSystemTime(new Date("2026-05-31T12:00:00Z"));
});

afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
  for (const root of tempRoots.splice(0)) {
    fs.rmSync(root, { recursive: true, force: true });
  }
});

function makeTempDir(name = "oxlyc-workspace-repository-test-"): string {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), name));
  tempRoots.push(dir);
  return dir;
}

function deps(): WorkspaceRepositoryDeps {
  return {
    settingsRoot: makeTempDir("oxlyc-workspace-repository-settings-"),
    defaultProjectsRoot: makeTempDir("oxlyc-workspace-repository-default-projects-"),
  };
}

describe("workspace repository", () => {
  it("yields during a long list and preserves synchronous project summaries and ordering", async () => {
    vi.useRealTimers();
    const settings = deps();
    for (const name of ["A", "B", "C"]) {
      createWorkspaceProject({ rootPath: makeTempDir(), record: { name } }, settings);
    }
    const expected = listWorkspaceProjects(settings);
    let time = 0;
    vi.spyOn(performance, "now").mockImplementation(() => time += 5);
    let yielded = false;
    setImmediate(() => { yielded = true });
    const summaries = await listWorkspaceProjectsAsync(settings);
    expect(yielded).toBe(true);
    expect(summaries).toEqual(expected);
  });

  it("does not touch unrelated project drives when looking up a single workspace", () => {
    const settings = deps();
    const otherRoot = makeTempDir();
    createWorkspaceProject({ rootPath: otherRoot, record: { name: "Other" } }, settings);
    const root = makeTempDir();
    const { id } = createWorkspaceProject({ rootPath: root, record: { name: "Current" } }, settings);
    const exists = vi.spyOn(fs, "existsSync");
    expect(resolveWorkspaceProjectDir(id, settings)).toBe(root);
    expect(readWorkspaceProject(id, settings)?.id).toBe(id);
    expect(diagnoseWorkspaceProject(id, settings).status).toBe("ok");
    expect(exists).not.toHaveBeenCalledWith(otherRoot);
  });

  it("keeps projects under a previous default root native after the default location changes", () => {
    const settingsRoot = makeTempDir("oxlyc-workspace-repository-settings-");
    const oldDefaultRoot = makeTempDir("oxlyc-workspace-old-default-");
    const newDefaultRoot = makeTempDir("oxlyc-workspace-new-default-");
    const oldProjectRoot = path.join(oldDefaultRoot, "old-project");
    const originalDeps: WorkspaceRepositoryDeps = {
      settingsRoot,
      defaultProjectsRoot: oldDefaultRoot,
    };
    const changedDeps: WorkspaceRepositoryDeps = {
      settingsRoot,
      defaultProjectsRoot: newDefaultRoot,
    };
    const created = createWorkspaceProject(
      {
        rootPath: oldProjectRoot,
        record: { name: "Old native project" },
        origin: { source: "native", nativeRootPath: oldDefaultRoot },
      },
      originalDeps,
    );

    expect(listWorkspaceProjects(changedDeps)[0]).toMatchObject({ id: created.id, source: "native" });
    expect(deleteWorkspaceProject(created.id, changedDeps)).toEqual({ id: created.id, deleted: true });
    expect(fs.existsSync(oldProjectRoot)).toBe(false);
  });

  it("never reclassifies an external project when its ancestor becomes the new default root", () => {
    const settingsRoot = makeTempDir("oxlyc-workspace-repository-settings-");
    const oldDefaultRoot = makeTempDir("oxlyc-workspace-old-default-");
    const newDefaultRoot = makeTempDir("oxlyc-workspace-new-default-");
    const externalRoot = path.join(newDefaultRoot, "existing-external-project");
    const marker = path.join(externalRoot, "keep-me.txt");
    const originalDeps: WorkspaceRepositoryDeps = { settingsRoot, defaultProjectsRoot: oldDefaultRoot };
    const changedDeps: WorkspaceRepositoryDeps = { settingsRoot, defaultProjectsRoot: newDefaultRoot };
    const created = createWorkspaceProject(
      {
        rootPath: externalRoot,
        record: { name: "External project" },
        origin: { source: "folder" },
      },
      originalDeps,
    );
    fs.writeFileSync(marker, "must survive", "utf8");

    expect(listWorkspaceProjects(changedDeps)[0]).toMatchObject({ id: created.id, source: "folder" });
    expect(deleteWorkspaceProject(created.id, changedDeps)).toEqual({ id: created.id, deleted: false });
    expect(fs.readFileSync(marker, "utf8")).toBe("must survive");
  });

  it("creates a project in the selected root path", () => {
    const selectedRoot = makeTempDir();
    const repoDeps = deps();

    const created = createWorkspaceProject(
      { rootPath: selectedRoot, record: { name: "Selected Folder Project", payload: { scenes: [] } } },
      repoDeps,
    );

    expect(created).toMatchObject({
      name: "Selected Folder Project",
      version: 2,
      payload: { scenes: [] },
      lastKnownRootPath: path.resolve(selectedRoot),
    });
    expect(fs.existsSync(workspaceProjectFile(selectedRoot))).toBe(true);
    expect(fs.existsSync(path.join(repoDeps.defaultProjectsRoot, created.id))).toBe(false);
    expect(listWorkspaceProjects(repoDeps)[0]).toMatchObject({
      id: created.id,
      rootPath: path.resolve(selectedRoot),
      missing: false,
    });
  });

  it("reads a project by id through the recent registry", () => {
    const selectedRoot = makeTempDir();
    const repoDeps = deps();
    const created = createWorkspaceProject(
      { rootPath: selectedRoot, record: { name: "Read Me", payload: { script: "hello" } } },
      repoDeps,
    );

    const read = readWorkspaceProject(created.id, repoDeps);

    expect(read).toEqual(created);
  });

  it("saves payload into .oxlyc/project.json", () => {
    const selectedRoot = makeTempDir();
    const repoDeps = deps();
    const created = createWorkspaceProject(
      { rootPath: selectedRoot, record: { name: "Save Me", payload: { draft: 1 } } },
      repoDeps,
    );
    vi.setSystemTime(new Date("2026-05-31T12:30:00Z"));

    const saved = saveWorkspaceProject(created.id, { name: "Saved Name", payload: { draft: 2 } }, repoDeps);
    const raw = JSON.parse(fs.readFileSync(workspaceProjectFile(selectedRoot), "utf8"));

    expect(saved).toMatchObject({
      id: created.id,
      name: "Saved Name",
      createdAt: created.createdAt,
      updatedAt: Date.parse("2026-05-31T12:30:00Z"),
      savedAt: Date.parse("2026-05-31T12:30:00Z"),
      revision: created.revision + 1,
      payload: { draft: 2 },
    });
    expect(raw.payload).toEqual({ draft: 2 });
    expect(JSON.parse(fs.readFileSync(workspaceProjectBackupFile(selectedRoot), "utf8")).payload).toEqual({ draft: 1 });
  });

  it('protects the only backup when opening a folder and restores only the matching current project', () => {
    const rootPath = makeTempDir();
    const repo = deps();
    const created = createWorkspaceProject({ rootPath, record: { name: 'Original', payload: { text: 'kept' } } }, repo);
    const backup = workspaceProjectBackupFile(rootPath);
    const saved = fs.readFileSync(backup);
    fs.unlinkSync(workspaceProjectFile(rootPath));
    expect(() => createWorkspaceProject({ rootPath, record: { name: 'Blank' } }, repo)).toThrow();
    expect(fs.readFileSync(backup)).toEqual(saved);
    expect(fs.existsSync(workspaceProjectFile(rootPath))).toBe(false);
    const standalone = path.join(rootPath, 'project.json');
    fs.writeFileSync(standalone, 'unrelated');
    expect(recoverWorkspaceProject(created.id, repo)).toMatchObject({ id: created.id, payload: { text: 'kept' } });
    expect(fs.readFileSync(standalone, 'utf8')).toBe('unrelated');
  });

  it('never restores over a different project even when its manifest is incomplete', () => {
    const rootPath = makeTempDir();
    const repo = deps();
    const created = createWorkspaceProject({ rootPath, record: { name: 'Original' } }, repo);
    const file = workspaceProjectFile(rootPath);
    const other = JSON.stringify({ version: 2, id: 'different-project' });
    fs.writeFileSync(file, other);
    expect(diagnoseWorkspaceProject(created.id, repo)).toMatchObject({ status: 'id-mismatch', recoverable: false });
    expect(() => recoverWorkspaceProject(created.id, repo)).toThrow();
    expect(fs.readFileSync(file, 'utf8')).toBe(other);
  });

  it("diagnoses and recovers a corrupt manifest from the last valid backup", () => {
    const selectedRoot = makeTempDir();
    const repoDeps = deps();
    const created = createWorkspaceProject(
      { rootPath: selectedRoot, record: { name: "Recover Me", payload: { draft: 1 } } },
      repoDeps,
    );
    saveWorkspaceProject(created.id, { name: "Recover Me", payload: { draft: 2 } }, repoDeps);
    fs.writeFileSync(workspaceProjectFile(selectedRoot), "{bad json");

    expect(diagnoseWorkspaceProject(created.id, repoDeps)).toMatchObject({
      status: "corrupt-manifest",
      recoverable: true,
      backupAvailable: true,
    });
    const recovered = recoverWorkspaceProject(created.id, repoDeps);
    expect(recovered.payload).toEqual({ draft: 1 });
    expect(readWorkspaceProject(created.id, repoDeps)?.payload).toEqual({ draft: 1 });
    expect(fs.existsSync(workspaceProjectQuarantineFile(selectedRoot, Date.now()))).toBe(true);
  });

  it("removes a project reference without deleting rootPath", () => {
    const selectedRoot = makeTempDir();
    const repoDeps = deps();
    const created = createWorkspaceProject(
      { rootPath: selectedRoot, record: { name: "Remove Reference", payload: {} } },
      repoDeps,
    );

    const result = removeWorkspaceProjectReference(created.id, repoDeps);

    expect(result).toEqual({ id: created.id, deleted: false });
    expect(readWorkspaceProject(created.id, repoDeps)).toBeNull();
    expect(fs.existsSync(workspaceProjectFile(selectedRoot))).toBe(true);
  });

  it("returns missing=true when the folder no longer exists", () => {
    const selectedRoot = makeTempDir();
    const repoDeps = deps();
    const created = createWorkspaceProject(
      { rootPath: selectedRoot, record: { name: "Missing Folder", payload: {} } },
      repoDeps,
    );
    fs.rmSync(selectedRoot, { recursive: true, force: true });

    expect(listWorkspaceProjects(repoDeps)).toEqual([
      expect.objectContaining({ id: created.id, name: "Missing Folder", missing: true, rootPath: path.resolve(selectedRoot) }),
    ]);
    expect(readWorkspaceProject(created.id, repoDeps)).toBeNull();
    expect(resolveWorkspaceProjectDir(created.id, repoDeps)).toBeNull();
  });

  it("keeps readable projects available when one workspace manifest is broken", () => {
    const brokenRoot = makeTempDir();
    const healthyRoot = makeTempDir();
    const repoDeps = deps();
    const broken = createWorkspaceProject(
      { rootPath: brokenRoot, record: { name: "Broken Manifest", payload: {} } },
      repoDeps,
    );
    const healthy = createWorkspaceProject(
      { rootPath: healthyRoot, record: { name: "Healthy", payload: { script: "ok" } } },
      repoDeps,
    );
    fs.writeFileSync(workspaceProjectFile(brokenRoot), "{bad json");
    const warnSpy = vi.spyOn(console, "warn").mockImplementation(() => undefined);

    const projects = listWorkspaceProjects(repoDeps);

    expect(projects.find((project) => project.id === healthy.id)).toMatchObject({
      id: healthy.id,
      missing: false,
    });
    // 文件夹仍在时不能把「清单损坏」伪装成 missing；上层会把 native missing 当真删并摘掉 registry，
    // 从而连恢复入口都消失。保留卡片，打开时再走 diagnose/recover。
    expect(projects.find((project) => project.id === broken.id)).toMatchObject({ id: broken.id, missing: false });
    expect(readWorkspaceProject(healthy.id, repoDeps)).toMatchObject({ id: healthy.id });
    expect(readWorkspaceProject(broken.id, repoDeps)).toBeNull();
    warnSpy.mockRestore();
  });

  it("returns null for stale registry entries whose manifest id does not match", () => {
    const staleRoot = makeTempDir();
    const actualRoot = makeTempDir();
    const repoDeps = deps();
    const stale = createWorkspaceProject(
      { rootPath: staleRoot, record: { name: "Stale", payload: {} } },
      repoDeps,
    );
    const actual = createWorkspaceProject(
      { rootPath: actualRoot, record: { name: "Actual", payload: {} } },
      repoDeps,
    );
    const registry = JSON.parse(fs.readFileSync(recentWorkspacesPath(repoDeps.settingsRoot), "utf8"));
    fs.writeFileSync(
      recentWorkspacesPath(repoDeps.settingsRoot),
      JSON.stringify(
        registry.map((entry: { id: string; rootPath: string }) =>
          entry.id === stale.id ? { ...entry, rootPath: path.resolve(actualRoot) } : entry,
        ),
        null,
        2,
      ),
    );

    expect(readWorkspaceProject(stale.id, repoDeps)).toBeNull();
    expect(resolveWorkspaceProjectDir(stale.id, repoDeps)).toBeNull();
    expect(resolveWorkspaceProjectDir(actual.id, repoDeps)).toBe(path.resolve(actualRoot));
  });
});

describe("project identity for repeated asset lookups", () => {
  it("resolves indexed projects repeatedly without reading their canvas payload", () => {
    const selectedRoot = makeTempDir(), repoDeps = deps();
    const created = createWorkspaceProject({ rootPath: selectedRoot, record: { name: "Large project", payload: { text: "x".repeat(500_000) } } }, repoDeps);
    const reads = vi.spyOn(fs, "readFileSync");
    for (let i = 0; i < 16; i++) expect(resolveWorkspaceProjectDir(created.id, repoDeps)).toBe(path.resolve(selectedRoot));
    expect(reads.mock.calls.filter(([file]) => String(file) === workspaceProjectFile(selectedRoot))).toHaveLength(0);
  });

  it("repairs a broken summary once, then rejects replacement identities and deleted manifests", () => {
    const selectedRoot = makeTempDir(), repoDeps = deps();
    const created = createWorkspaceProject({ rootPath: selectedRoot, record: { name: "Identity", payload: {} } }, repoDeps);
    fs.writeFileSync(path.join(selectedRoot, ".oxlyc", "project-summary.json"), "{broken");
    expect(resolveWorkspaceProjectDir(created.id, repoDeps)).toBe(path.resolve(selectedRoot));
    const reads = vi.spyOn(fs, "readFileSync");
    expect(resolveWorkspaceProjectDir(created.id, repoDeps)).toBe(path.resolve(selectedRoot));
    expect(reads.mock.calls.filter(([file]) => String(file) === workspaceProjectFile(selectedRoot))).toHaveLength(0);
    reads.mockRestore();
    fs.writeFileSync(workspaceProjectFile(selectedRoot), JSON.stringify({ ...created, id: "a-different-project-identity" }));
    expect(resolveWorkspaceProjectDir(created.id, repoDeps)).toBeNull();
    fs.unlinkSync(workspaceProjectFile(selectedRoot));
    expect(resolveWorkspaceProjectDir(created.id, repoDeps)).toBeNull();
  });

  it("uses the updated registry after a project folder is moved", () => {
    const selectedRoot = makeTempDir(), repoDeps = deps(), destinationRoot = makeTempDir();
    const created = createWorkspaceProject({ rootPath: selectedRoot, record: { name: "Moved", payload: {} } }, repoDeps);
    expect(resolveWorkspaceProjectDir(created.id, repoDeps)).toBe(path.resolve(selectedRoot));
    const movedRoot = path.join(destinationRoot, "moved");
    fs.renameSync(selectedRoot, movedRoot);
    expect(resolveWorkspaceProjectDir(created.id, repoDeps)).toBeNull();
    const registryFile = recentWorkspacesPath(repoDeps.settingsRoot);
    const entries = JSON.parse(fs.readFileSync(registryFile, "utf8"));
    fs.writeFileSync(registryFile, JSON.stringify(entries.map((entry: { id: string; rootPath: string }) => entry.id === created.id ? { ...entry, rootPath: movedRoot } : entry)));
    expect(resolveWorkspaceProjectDir(created.id, repoDeps)).toBe(movedRoot);
  });

  it("does not read or migrate a standalone project, even when registered", () => {
    const selectedRoot = makeTempDir(), repoDeps = deps();
    fs.writeFileSync(path.join(selectedRoot, "project.json"), JSON.stringify({ id: "legacy-asset-project", name: "Legacy", version: 1, createdAt: 1, updatedAt: 2, payload: { script: "keep" } }));
    fs.writeFileSync(recentWorkspacesPath(repoDeps.settingsRoot), JSON.stringify([{ id: "legacy-asset-project", name: "Legacy", rootPath: selectedRoot, lastOpenedAt: Date.now(), source: "folder" }]));
    expect(resolveWorkspaceProjectDir("legacy-asset-project", repoDeps)).toBeNull();
    expect(readWorkspaceProject("legacy-asset-project", repoDeps)).toBeNull();
    expect(diagnoseWorkspaceProject("legacy-asset-project", repoDeps)).toMatchObject({ status: 'unsupported-format', recoverable: false });
    expect(() => saveWorkspaceProject('legacy-asset-project', {}, repoDeps)).toThrow();
    expect(fs.readdirSync(selectedRoot)).toEqual(['project.json']);
  });

  it.each([1, 3])("does not alter an unsupported v%s manifest or replace it with a current backup", version => {
    const rootPath = makeTempDir(), repoDeps = deps();
    const created = createWorkspaceProject({ rootPath, record: { name: 'User project' } }, repoDeps);
    const raw = JSON.stringify({ ...created, version, payload: { image: 'data:image/png;base64,YWJj' } });
    fs.writeFileSync(workspaceProjectFile(rootPath), raw);
    expect(readWorkspaceProject(created.id, repoDeps)).toBeNull();
    expect(diagnoseWorkspaceProject(created.id, repoDeps)).toMatchObject({ status: 'unsupported-format', recoverable: false });
    expect(() => recoverWorkspaceProject(created.id, repoDeps)).toThrow();
    expect(() => saveWorkspaceProject(created.id, {}, repoDeps)).toThrow();
    expect(() => createWorkspaceProject({ rootPath, record: {} }, repoDeps)).toThrow();
    expect(fs.readFileSync(workspaceProjectFile(rootPath), 'utf8')).toBe(raw);
  });
});

describe("draft lifecycle + empty-draft GC", () => {
  // native 项目 = rootPath 落在默认根之下（oxlyc 自管目录）。
  function nativeRoot(deps: WorkspaceRepositoryDeps, name: string): string {
    return path.join(deps.defaultProjectsRoot, name);
  }
  function writeAsset(rootPath: string): void {
    const dir = path.join(rootPath, "assets", "generated", "2026-05-31");
    fs.mkdirSync(dir, { recursive: true });
    fs.writeFileSync(path.join(dir, "shot.png"), "binary");
  }

  it("persists draft:true onto a freshly created blank project, and clears it on first save (promote)", () => {
    const repoDeps = deps();
    const created = createWorkspaceProject(
      { rootPath: nativeRoot(repoDeps, "blank-a"), record: { name: "空白", draft: true, payload: { scenes: [] } } },
      repoDeps,
    );
    expect(created.draft).toBe(true);
    expect(created.revision).toBe(0);
    expect(readWorkspaceProject(created.id, repoDeps)?.draft).toBe(true);

    const saved = saveWorkspaceProject(created.id, { name: "空白", payload: { scenes: [{ id: "s1" }] } }, repoDeps);
    expect(saved.revision).toBe(1);
    expect(saved.draft).toBeUndefined();
    expect(readWorkspaceProject(created.id, repoDeps)?.draft).toBeUndefined();
  });

  it("recycles a native, never-edited, asset-free draft", () => {
    const repoDeps = deps();
    const draft = createWorkspaceProject(
      { rootPath: nativeRoot(repoDeps, "blank-gc"), record: { name: "空白", draft: true } },
      repoDeps,
    );
    const dir = resolveWorkspaceProjectDir(draft.id, repoDeps);
    expect(dir).toBeTruthy();

    const result = gcEmptyDraftWorkspaceProjects(repoDeps);
    expect(result.recycled).toContain(draft.id);
    expect(fs.existsSync(dir as string)).toBe(false);
    expect(listWorkspaceProjects(repoDeps).some((p) => p.id === draft.id)).toBe(false);
  });

  it("keeps drafts that have user assets on disk (defense in depth)", () => {
    const repoDeps = deps();
    const draft = createWorkspaceProject(
      { rootPath: nativeRoot(repoDeps, "blank-with-asset"), record: { name: "空白", draft: true } },
      repoDeps,
    );
    writeAsset(resolveWorkspaceProjectDir(draft.id, repoDeps) as string);

    const result = gcEmptyDraftWorkspaceProjects(repoDeps);
    expect(result.recycled).not.toContain(draft.id);
    expect(readWorkspaceProject(draft.id, repoDeps)).not.toBeNull();
  });

  it.each([
    'assets/imported/voice.wav',
    '1-1/videos/clip.mp4',
    '音乐/收藏音乐/favorite.mp3',
    'exports/final.mp4',
    '.oxlyc/native-media/output.png',
    'notes.custom',
    'AGENTS.md',
  ])("keeps draft files anywhere in the project: %s", (relative) => {
    const repoDeps = deps();
    const dir = nativeRoot(repoDeps, 'draft-user-files');
    const draft = createWorkspaceProject({ rootPath: dir, record: { name: '草稿', draft: true } }, repoDeps);
    const file = path.join(dir, relative);
    fs.mkdirSync(path.dirname(file), { recursive: true });
    fs.writeFileSync(file, 'user-content');
    expect(gcEmptyDraftWorkspaceProjects(repoDeps).recycled).not.toContain(draft.id);
    // Listing refreshes the managed charter, preserving user-authored rules.
    const contents = fs.readFileSync(file, 'utf8');
    if (relative === 'AGENTS.md') expect(contents.startsWith('user-content')).toBe(true);
    else expect(contents).toBe('user-content');
  });

  it("keeps drafts with directory links instead of following them during GC", () => {
    const repoDeps = deps();
    const dir = nativeRoot(repoDeps, 'draft-link');
    const draft = createWorkspaceProject({ rootPath: dir, record: { draft: true } }, repoDeps);
    const target = makeTempDir();
    fs.symlinkSync(target, path.join(dir, 'linked-folder'), process.platform === 'win32' ? 'junction' : 'dir');
    expect(gcEmptyDraftWorkspaceProjects(repoDeps).recycled).not.toContain(draft.id);
    expect(fs.existsSync(dir)).toBe(true);
  });

  it("keeps drafts when a directory cannot be inspected", () => {
    const repoDeps = deps();
    const dir = nativeRoot(repoDeps, 'draft-unreadable');
    const draft = createWorkspaceProject({ rootPath: dir, record: { draft: true } }, repoDeps);
    const read = fs.readdirSync;
    vi.spyOn(fs, 'readdirSync').mockImplementation(((...args: Parameters<typeof fs.readdirSync>) => {
      if (String(args[0]) === path.join(dir, 'exports')) throw new Error('fixture: unreadable');
      return read(...args);
    }) as typeof fs.readdirSync);
    expect(gcEmptyDraftWorkspaceProjects(repoDeps).recycled).not.toContain(draft.id);
    expect(fs.existsSync(dir)).toBe(true);
  });

  it("keeps edited drafts (revision > 0)", () => {
    const repoDeps = deps();
    const draft = createWorkspaceProject(
      { rootPath: nativeRoot(repoDeps, "blank-edited"), record: { name: "空白", draft: true } },
      repoDeps,
    );
    saveWorkspaceProject(draft.id, { name: "已编辑", payload: { scenes: [{ id: "s1" }] } }, repoDeps);

    const result = gcEmptyDraftWorkspaceProjects(repoDeps);
    expect(result.recycled).not.toContain(draft.id);
    expect(readWorkspaceProject(draft.id, repoDeps)).not.toBeNull();
  });

  it("never touches non-draft native projects", () => {
    const repoDeps = deps();
    const normal = createWorkspaceProject(
      { rootPath: nativeRoot(repoDeps, "normal"), record: { name: "普通" } },
      repoDeps,
    );
    const result = gcEmptyDraftWorkspaceProjects(repoDeps);
    expect(result.recycled).not.toContain(normal.id);
    expect(readWorkspaceProject(normal.id, repoDeps)).not.toBeNull();
  });

  it("never deletes an external folder draft — only the registry binding could change, files stay", () => {
    const repoDeps = deps();
    const externalRoot = makeTempDir("oxlyc-external-folder-"); // 不在默认根下 = folder
    const draft = createWorkspaceProject(
      { rootPath: externalRoot, record: { name: "外部", draft: true } },
      repoDeps,
    );
    const result = gcEmptyDraftWorkspaceProjects(repoDeps);
    expect(result.recycled).not.toContain(draft.id);
    expect(fs.existsSync(workspaceProjectFile(externalRoot))).toBe(true);
  });
});
