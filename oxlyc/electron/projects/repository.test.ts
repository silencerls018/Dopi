import os from "node:os";
import fs from "node:fs";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("electron", () => ({
  app: { getPath: () => os.tmpdir(), getAppPath: () => process.cwd() },
}));

import {
  createProject,
  listProjects,
  listProjectsAsync,
  listProjectsForTools,
  resetEmptyDraftGcGuard,
  sanitizeName,
} from "./repository";
import { findMovedWorkspace } from "../workspace/workspaceDiscovery";
import { findRecentWorkspace, recentWorkspacesPath } from "../workspace/workspaceRegistry";

describe("sanitizeName", () => {
  it("replaces filesystem-unsafe characters with underscore", () => {
    expect(sanitizeName('a/b:c*d?e"f')).toBe("a_b_c_d_e_f");
    expect(sanitizeName("a\\b|c<d>e")).toBe("a_b_c_d_e");
  });
  it("collapses whitespace and trims", () => {
    expect(sanitizeName("  hello   world  ")).toBe("hello world");
  });
  it("falls back when empty/blank", () => {
    expect(sanitizeName("")).toBe("Untitled");
    expect(sanitizeName("   ")).toBe("Untitled");
    expect(sanitizeName("", "Project")).toBe("Project");
  });
  it("caps length at 90 chars", () => {
    expect(sanitizeName("x".repeat(200)).length).toBe(90);
  });
});

describe("findMovedWorkspace", () => {
  let root = "";
  let prevEnv: string | undefined;
  beforeEach(() => {
    prevEnv = process.env.OXLYC_PROJECTS_DIR;
    root = fs.mkdtempSync(path.join(os.tmpdir(), "oxlyc-projroot-"));
    process.env.OXLYC_PROJECTS_DIR = root;
  });
  afterEach(() => {
    if (prevEnv === undefined) delete process.env.OXLYC_PROJECTS_DIR;
    else process.env.OXLYC_PROJECTS_DIR = prevEnv;
    fs.rmSync(root, { recursive: true, force: true });
  });

  it("ignores standalone project.json without modifying it", () => {
    const dir = path.join(root, "any-renamed-folder");
    fs.mkdirSync(dir, { recursive: true });
    fs.writeFileSync(path.join(dir, "project.json"), JSON.stringify({ id: "id-legacy", name: "L", version: 1 }));
    expect(findMovedWorkspace(root, "id-legacy")).toBeNull();
    expect(fs.readdirSync(dir)).toEqual(["project.json"]);
  });

  it("按 .oxlyc/project.json 找到被改名的 workspace 项目（核心修复）", () => {
    const dir = path.join(root, "renamed-after-move");
    fs.mkdirSync(path.join(dir, ".oxlyc"), { recursive: true });
    fs.writeFileSync(path.join(dir, ".oxlyc", "project.json"), JSON.stringify({ id: "id-oxlyc", name: "W", version: 2, createdAt: 1, updatedAt: 2 }));
    expect(findMovedWorkspace(root, "id-oxlyc")).toBe(dir);
  });

  it("找不到匹配 id 时返回 null", () => {
    expect(findMovedWorkspace(root, "nope")).toBeNull();
  });
});

// 启动 GC 挂在 listProjects 首次调用：回收上个进程遗留的空白草稿，但只跑一次——
// 本会话之后新建的草稿绝不被误删（once-guard）。
describe("listProjects 启动一次 GC（空白草稿回收）", () => {
  let projectsRoot = "";
  let settingsRoot = "";
  let prevProjects: string | undefined;
  let prevSettings: string | undefined;
  beforeEach(() => {
    prevProjects = process.env.OXLYC_PROJECTS_DIR;
    prevSettings = process.env.OXLYC_SETTINGS_DIR;
    projectsRoot = fs.mkdtempSync(path.join(os.tmpdir(), "oxlyc-gc-proj-"));
    settingsRoot = fs.mkdtempSync(path.join(os.tmpdir(), "oxlyc-gc-settings-"));
    process.env.OXLYC_PROJECTS_DIR = projectsRoot;
    process.env.OXLYC_SETTINGS_DIR = settingsRoot;
    resetEmptyDraftGcGuard();
  });
  afterEach(() => {
    if (prevProjects === undefined) delete process.env.OXLYC_PROJECTS_DIR;
    else process.env.OXLYC_PROJECTS_DIR = prevProjects;
    if (prevSettings === undefined) delete process.env.OXLYC_SETTINGS_DIR;
    else process.env.OXLYC_SETTINGS_DIR = prevSettings;
    fs.rmSync(projectsRoot, { recursive: true, force: true });
    fs.rmSync(settingsRoot, { recursive: true, force: true });
  });

  it("MCP 列项目不回收其他客户端正在使用的空白草稿，也不消耗桌面首次回收标记", () => {
    const draft = createProject({ name: "仍在编辑", draft: true });
    expect(listProjectsForTools().some((p) => p.id === draft.id)).toBe(true);
    expect(listProjectsForTools().some((p) => p.id === draft.id)).toBe(true);
    expect(listProjects().some((p) => p.id === draft.id)).toBe(false);
  });

  it("首次列举回收草稿，二次列举不再回收本会话新建的草稿", () => {
    const stale = createProject({ name: "上个进程的空白", draft: true });
    expect(listProjects().some((p) => p.id === stale.id)).toBe(false); // 首次 = 回收

    const fresh = createProject({ name: "本会话新建空白", draft: true });
    expect(listProjects().some((p) => p.id === fresh.id)).toBe(true); // 二次 = guard 已消费，保留
  });

  it("非草稿项目不被回收", () => {
    const keep = createProject({ name: "正常项目" });
    expect(listProjects().some((p) => p.id === keep.id)).toBe(true);
  });

  it("发现原有项目保留打开时间，移动后的目录仍会重新关联", async () => {
    const stable = createProject({ name: "原位置" });
    const moved = createProject({ name: "已移动" });
    const registry = recentWorkspacesPath(settingsRoot);
    const entries = JSON.parse(fs.readFileSync(registry, "utf8"));
    for (const entry of entries) entry.lastOpenedAt = 123;
    fs.writeFileSync(registry, JSON.stringify(entries));
    const destination = path.join(projectsRoot, "新的位置");
    fs.renameSync(findRecentWorkspace(settingsRoot, moved.id)!.rootPath, destination);
    const items = await listProjectsAsync();
    expect(items.map(item => item.id).sort()).toEqual([stable.id, moved.id].sort());
    expect(findRecentWorkspace(settingsRoot, stable.id)?.lastOpenedAt).toBe(123);
    expect(findRecentWorkspace(settingsRoot, moved.id)?.rootPath).toBe(destination);
  });

  it("异步列举期间重新出现的项目仍保留在项目库", async () => {
    const current = createProject({ name: "恢复中的项目" });
    const folder = findRecentWorkspace(settingsRoot, current.id)!.rootPath;
    expect(path.dirname(folder)).toBe(projectsRoot);
    const moved = path.join(projectsRoot, "moved");
    const original = listProjects();
    fs.renameSync(folder, moved);
    const pending = listProjectsAsync();
    fs.renameSync(moved, folder);
    await pending;
    expect(findRecentWorkspace(settingsRoot, current.id)?.missing).toBe(false);
    expect(await listProjectsAsync()).toEqual(original);
  });

  it("在创建入口冻结默认项目与打开文件夹的来源", () => {
    const native = createProject({ name: "默认位置项目" });
    const externalRoot = path.join(projectsRoot, "用户显式打开的文件夹");
    const external = createProject({ name: "外部文件夹", rootPath: externalRoot });

    expect(findRecentWorkspace(settingsRoot, native.id)).toMatchObject({
      source: "native",
      nativeRootPath: path.resolve(projectsRoot),
    });
    expect(findRecentWorkspace(settingsRoot, external.id)).toMatchObject({ source: "folder" });
  });
});
