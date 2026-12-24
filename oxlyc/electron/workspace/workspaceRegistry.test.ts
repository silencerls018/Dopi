import fs from "node:fs";
import { randomUUID } from "node:crypto";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  backfillWorkspaceOrigins,
  findRecentWorkspace,
  listRecentWorkspaces,
  recentWorkspacesPath,
  rememberWorkspace,
  relocateRecentWorkspace,
  removeWorkspaceReference,
} from "./workspaceRegistry";
import type { WorkspaceProjectRecordV2 } from "./workspaceTypes";

const tempRoots: string[] = [];

beforeEach(() => {
  vi.useFakeTimers();
  vi.setSystemTime(new Date("2026-05-31T12:00:00Z"));
});

afterEach(() => {
  vi.restoreAllMocks();
  vi.useRealTimers();
  for (const root of tempRoots.splice(0)) {
    fs.rmSync(root, { recursive: true, force: true });
  }
});

function makeTempDir(name = "oxlyc-workspace-registry-test-"): string {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), name));
  tempRoots.push(dir);
  return dir;
}

function record(id: string, rootPath: string, name = id): WorkspaceProjectRecordV2 {
  return {
    id,
    name,
    version: 2,
    createdAt: 100,
    updatedAt: 200,
    savedAt: 300,
    revision: 0,
    lastKnownRootPath: rootPath,
  };
}

describe("recentWorkspacesPath", () => {
  it("stores the registry under the settings root", () => {
    const settingsRoot = makeTempDir();

    expect(recentWorkspacesPath(settingsRoot)).toBe(path.join(settingsRoot, "recent-workspaces.json"));
  });
});

describe("workspace registry locking", () => {
  function failNextAcquisition(root: string, code: string) {
    const lock = recentWorkspacesPath(root) + ".lock";
    const mkdir = fs.mkdirSync;
    let attempts = 0;
    vi.spyOn(fs, "mkdirSync").mockImplementation((dir, options) => {
      if (dir === lock && ++attempts === 1) throw Object.assign(new Error(code), { code });
      return mkdir(dir, options);
    });
    return () => attempts;
  }

  it.each(["EPERM", "EBUSY", "EACCES"])("retries %s before touching a fresh registry", code => {
    const root = path.join(makeTempDir(), "settings");
    const attempts = failNextAcquisition(root, code);
    rememberWorkspace(root, record("new", root));
    expect(attempts()).toBe(2);
    expect(findRecentWorkspace(root, "new")).not.toBeNull();
    expect(fs.existsSync(recentWorkspacesPath(root) + ".lock")).toBe(false);
  });

  it("does not write through a failed acquisition", () => {
    const root = makeTempDir();
    failNextAcquisition(root, "ENOSPC");
    expect(() => rememberWorkspace(root, record("new", root))).toThrow("ENOSPC");
    expect(fs.existsSync(recentWorkspacesPath(root))).toBe(false);
  });

  it("retries Windows lock cleanup without repeating a committed write", () => {
    const root = makeTempDir();
    const unlink = vi.spyOn(fs, "unlinkSync").mockImplementationOnce(() => {
      throw Object.assign(new Error("locked"), { code: "EPERM" });
    });
    const rename = vi.spyOn(fs, "renameSync");
    rememberWorkspace(root, record("new", root));
    expect(unlink).toHaveBeenCalledTimes(2);
    expect(rename).toHaveBeenCalledTimes(1);
    expect(fs.existsSync(recentWorkspacesPath(root) + ".lock")).toBe(false);
  });

  it.each(["next writer", "background"])("recovers a Windows file held past cleanup via %s", mode => {
    const root = makeTempDir();
    const lock = recentWorkspacesPath(root) + ".lock";
    const unlink = fs.unlinkSync;
    let denied = 6;
    vi.spyOn(fs, "unlinkSync").mockImplementation(file => {
      if (path.dirname(String(file)) === lock && denied-- > 0) {
        throw Object.assign(new Error("held open"), { code: "EBUSY" });
      }
      unlink(file);
    });
    vi.spyOn(Atomics, "wait").mockReturnValue("timed-out");
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    const rename = vi.spyOn(fs, "renameSync");
    rememberWorkspace(root, record("first", root));
    expect(warn).toHaveBeenCalledWith("[workspace] Could not release registry lock", "EBUSY");
    expect(fs.existsSync(lock)).toBe(true);
    if (mode === "background") {
      vi.advanceTimersByTime(1000);
      expect(fs.existsSync(lock)).toBe(false);
    }
    rememberWorkspace(root, record("second", root));
    expect(rename).toHaveBeenCalledTimes(2);
    expect(listRecentWorkspaces(root).map(x => x.id).sort()).toEqual(["first", "second"]);
    expect(fs.existsSync(lock)).toBe(false);
    fs.mkdirSync(lock);
    const other = path.join(lock, process.pid + "-" + randomUUID());
    fs.writeFileSync(other, "");
    vi.advanceTimersByTime(10000);
    expect(fs.existsSync(other)).toBe(true);
  });

  it("reclaims an abandoned empty lock but never removes unrelated files", () => {
    const root = makeTempDir();
    const lock = recentWorkspacesPath(root) + ".lock";
    fs.mkdirSync(lock);
    fs.utimesSync(lock, 1, 1);
    rememberWorkspace(root, record("new", root));
    fs.mkdirSync(lock);
    const unrelated = path.join(lock, "unrelated");
    fs.writeFileSync(unrelated, "keep");
    vi.spyOn(Atomics, "wait").mockReturnValue("timed-out");
    expect(() => removeWorkspaceReference(root, "new")).toThrow(/稍后重试/);
    expect(fs.readFileSync(unrelated, "utf8")).toBe("keep");
    expect(findRecentWorkspace(root, "new")).not.toBeNull();
  });

  it("keeps a live lock intact and recovers it only after the owner exits", () => {
    const root = makeTempDir();
    const lock = recentWorkspacesPath(root) + ".lock";
    const marker = path.join(lock, process.pid + "-" + randomUUID());
    fs.mkdirSync(lock);
    fs.writeFileSync(marker, "");
    vi.spyOn(Atomics, "wait").mockReturnValue("timed-out");
    expect(() => rememberWorkspace(root, record("blocked", root))).toThrow(/稍后重试/);
    expect(fs.existsSync(marker)).toBe(true);
    expect(fs.existsSync(recentWorkspacesPath(root))).toBe(false);
    vi.spyOn(process, "kill").mockImplementationOnce(() => {
      throw Object.assign(new Error("exited"), { code: "ESRCH" });
    });
    rememberWorkspace(root, record("new", root));
    expect(listRecentWorkspaces(root).map(entry => entry.id)).toEqual(["new"]);
    expect(fs.existsSync(lock)).toBe(false);
  });

  it("retries contention during a rename before moving the project exactly once", async () => {
    vi.useRealTimers();
    const root = makeTempDir();
    rememberWorkspace(root, record("p", root));
    const move = vi.fn();
    const attempts = failNextAcquisition(root, "EPERM");
    await relocateRecentWorkspace(root, "p", root, root + "-renamed", "New", move, vi.fn());
    expect(attempts()).toBe(2);
    expect(move).toHaveBeenCalledTimes(1);
    expect(findRecentWorkspace(root, "p")?.name).toBe("New");
  });
});

describe("workspace registry", () => {
  it("stores recent workspaces sorted by lastOpenedAt descending", () => {
    const settingsRoot = makeTempDir();
    const firstRoot = makeTempDir();
    const secondRoot = makeTempDir();

    vi.setSystemTime(new Date("2026-05-31T12:00:00Z"));
    rememberWorkspace(settingsRoot, record("project-1", firstRoot, "First"));
    vi.setSystemTime(new Date("2026-05-31T12:05:00Z"));
    const entries = rememberWorkspace(settingsRoot, record("project-2", secondRoot, "Second"));

    expect(entries.map((entry) => entry.id)).toEqual(["project-2", "project-1"]);
    expect(entries[0]).toMatchObject({
      id: "project-2",
      name: "Second",
      rootPath: path.resolve(secondRoot),
      missing: false,
      lastOpenedAt: Date.parse("2026-05-31T12:05:00Z"),
    });
  });

  it("dedupes by project id and updates the remembered root path", () => {
    const settingsRoot = makeTempDir();
    const oldRoot = makeTempDir();
    const newRoot = makeTempDir();

    rememberWorkspace(settingsRoot, record("project-1", oldRoot, "Old Name"));
    vi.setSystemTime(new Date("2026-05-31T12:10:00Z"));
    const entries = rememberWorkspace(settingsRoot, record("project-1", newRoot, "New Name"));

    expect(entries).toHaveLength(1);
    expect(entries[0]).toMatchObject({
      id: "project-1",
      name: "New Name",
      rootPath: path.resolve(newRoot),
      lastOpenedAt: Date.parse("2026-05-31T12:10:00Z"),
      missing: false,
    });
  });

  it("persists a project's creation origin across later saves", () => {
    const settingsRoot = makeTempDir();
    const nativeRoot = makeTempDir();
    const projectRoot = path.join(nativeRoot, "project-1");
    fs.mkdirSync(projectRoot);

    rememberWorkspace(settingsRoot, record("project-1", projectRoot), {
      source: "native",
      nativeRootPath: nativeRoot,
    });
    rememberWorkspace(settingsRoot, record("project-1", projectRoot, "Saved Again"));

    expect(findRecentWorkspace(settingsRoot, "project-1")).toMatchObject({
      source: "native",
      nativeRootPath: path.resolve(nativeRoot),
    });
  });

  it("backfills legacy entries once from the old default root", () => {
    const settingsRoot = makeTempDir();
    const oldDefaultRoot = makeTempDir();
    const nativeProjectRoot = path.join(oldDefaultRoot, "native-project");
    const externalProjectRoot = makeTempDir();
    fs.mkdirSync(nativeProjectRoot);
    rememberWorkspace(settingsRoot, record("native", nativeProjectRoot));
    rememberWorkspace(settingsRoot, record("external", externalProjectRoot));

    backfillWorkspaceOrigins(settingsRoot, oldDefaultRoot);

    expect(findRecentWorkspace(settingsRoot, "native")).toMatchObject({
      source: "native",
      nativeRootPath: path.resolve(oldDefaultRoot),
    });
    expect(findRecentWorkspace(settingsRoot, "external")).toMatchObject({ source: "folder" });
  });

  it("marks missing root paths without deleting entries", () => {
    const settingsRoot = makeTempDir();
    const workspaceRoot = makeTempDir();
    rememberWorkspace(settingsRoot, record("project-1", workspaceRoot, "Missing Soon"));
    fs.rmSync(workspaceRoot, { recursive: true, force: true });

    const entries = listRecentWorkspaces(settingsRoot);

    expect(entries).toHaveLength(1);
    expect(entries[0]).toMatchObject({ id: "project-1", missing: true });
  });

  it("finds a recent workspace without checking unrelated root paths", () => {
    const settingsRoot = makeTempDir();
    const targetRoot = makeTempDir();
    const slowRoot = path.join(settingsRoot, "offline-drive", "slow-workspace");
    const registryPath = recentWorkspacesPath(settingsRoot);
    fs.writeFileSync(
      registryPath,
      JSON.stringify([
        {
          id: "slow-project",
          name: "Slow Project",
          rootPath: slowRoot,
          lastOpenedAt: 2,
        },
        {
          id: "target-project",
          name: "Target Project",
          rootPath: targetRoot,
          lastOpenedAt: 1,
        },
      ]),
    );
    const existsSpy = vi.spyOn(fs, "existsSync");

    const entry = findRecentWorkspace(settingsRoot, "target-project");

    expect(entry).toMatchObject({
      id: "target-project",
      rootPath: path.resolve(targetRoot),
      missing: false,
    });
    expect(existsSpy).toHaveBeenCalledWith(registryPath);
    expect(existsSpy).toHaveBeenCalledWith(path.resolve(targetRoot));
    expect(existsSpy).not.toHaveBeenCalledWith(path.resolve(slowRoot));
    existsSpy.mockRestore();
  });

  it("removes a workspace reference without deleting the folder", () => {
    const settingsRoot = makeTempDir();
    const workspaceRoot = makeTempDir();
    fs.writeFileSync(path.join(workspaceRoot, "script.md"), "hello");
    rememberWorkspace(settingsRoot, record("project-1", workspaceRoot, "Keep Folder"));

    const entries = removeWorkspaceReference(settingsRoot, "project-1");

    expect(entries).toEqual([]);
    expect(fs.existsSync(path.join(workspaceRoot, "script.md"))).toBe(true);
  });

  it("rejects records without a current root path for the local registry", () => {
    const settingsRoot = makeTempDir();
    const noRoot = { ...record("project-1", makeTempDir()), lastKnownRootPath: undefined };

    expect(() => rememberWorkspace(settingsRoot, noRoot)).toThrow(/rootPath/i);
  });
});
