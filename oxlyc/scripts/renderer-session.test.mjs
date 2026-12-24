import { spawnSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { afterEach, expect, it, vi } from "vitest";
import { createRendererSession } from "./renderer-session.mjs";

const tmp = fileURLToPath(new URL("../.tmp", import.meta.url));
const roots = [];
const page = '<html><link rel="stylesheet" href="./base.css"><script type="module" src="./assets/app-abcd1234.js"></script></html>';
const lazy = "assets/assetFeedbackSource-old_0-Ab.js";

function fixture() {
  fs.mkdirSync(tmp, { recursive: true });
  const root = fs.mkdtempSync(path.join(tmp, "renderer-test-界面 #"));
  roots.push(root);
  const dist = path.join(root, "dist");
  fs.mkdirSync(path.join(dist, "assets"), { recursive: true });
  fs.writeFileSync(path.join(dist, "index.html"), page);
  fs.writeFileSync(path.join(dist, "base.css"), "body { color: white }");
  fs.writeFileSync(path.join(dist, "assets/app-abcd1234.js"), 'export const load = () => import("./assetFeedbackSource-old_0-Ab.js")');
  fs.writeFileSync(path.join(dist, lazy), 'export const version = "original"');
  return root;
}

afterEach(() => {
  vi.restoreAllMocks();
  for (const root of roots.splice(0)) {
    expect(path.dirname(fs.realpathSync(root))).toBe(fs.realpathSync(tmp));
    expect(path.basename(root)).toMatch(/^renderer-test-/);
    fs.rmSync(root, { recursive: true, force: true });
  }
});

it("isolates each renderer, including lazy modules, CSS and special characters in local paths", () => {
  const root = fixture();
  const first = createRendererSession(root, {}, [".", "--disable-gpu"]);
  const firstIndex = fileURLToPath(first.url);
  const original = path.dirname(firstIndex);
  fs.writeFileSync(path.join(root, "dist", lazy), 'export const version = "new"');
  fs.writeFileSync(path.join(root, "dist/base.css"), "body { color: black }");
  const second = createRendererSession(root, {});
  const secondIndex = fileURLToPath(second.url);
  expect(firstIndex).not.toBe(secondIndex);
  expect(fs.readFileSync(firstIndex, "utf8")).toBe(page);
  expect(fs.readFileSync(path.join(original, lazy), "utf8")).toContain("original");
  expect(fs.readFileSync(path.join(original, "base.css"), "utf8")).toContain("white");
  first.dispose();
  first.dispose();
  expect(fs.existsSync(original)).toBe(false);
  expect(fs.readFileSync(path.join(path.dirname(secondIndex), lazy), "utf8")).toContain("new");
  second.dispose();
  expect(fs.readdirSync(path.join(root, ".tmp"))).toEqual([]);
  expect(fs.readFileSync(path.join(root, "dist", lazy), "utf8")).toContain("new");
});

it.each(["index.html", "assets/app-abcd1234.js", lazy, "base.css"])("rejects an incomplete build missing %s", name => {
  const root = fixture();
  fs.unlinkSync(path.join(root, "dist", name));
  expect(() => createRendererSession(root, {})).toThrow(/界面副本/);
  expect(fs.readdirSync(path.join(root, ".tmp"))).toEqual([]);
});

it.each([
  ["index.html", page.slice(0, -10)],
  [lazy, 'new URL("decoder.worker-12ab34cd.js", import.meta.url)'],
  [lazy, 'import("./missing.js")'],
  ["base.css", ""],
])("detects truncated entries and missing transitive resources via %s", (name, content) => {
  const root = fixture();
  fs.writeFileSync(path.join(root, "dist", name), content);
  expect(() => createRendererSession(root, {})).toThrow(/界面副本/);
  expect(fs.readdirSync(path.join(root, ".tmp"))).toEqual([]);
});

it("declines a rebuild racing with the copy, even with an unchanged index", () => {
  const root = fixture();
  const copy = fs.copyFileSync;
  vi.spyOn(fs, "copyFileSync").mockImplementationOnce((...args) => {
    copy(...args);
    fs.writeFileSync(path.join(root, "dist", lazy), 'export const version = "replaced during copy"');
  });
  expect(() => createRendererSession(root, {})).toThrow(/界面副本/);
  expect(fs.readdirSync(path.join(root, ".tmp"))).toEqual([]);
});

it("does not replace custom renderers, live development or explicit Electron applications", () => {
  const root = fixture();
  for (const env of [{ VITE_DEV_SERVER_URL: "http://localhost:5273" }, { OXLYC_RENDERER_URL: "file:///another.html" },
    { OXLYC_DESKTOP_DEV: "1" }, { OXLYC_MUSIC_PROCESS: "1" }]) {
    expect(createRendererSession(root, env)).toBeUndefined();
  }
  for (const args of [["other.js"], [".", "--local-player"], ["--app=other"], ["--version"]]) {
    expect(createRendererSession(root, {}, args)).toBeUndefined();
  }
  expect(fs.existsSync(path.join(root, ".tmp"))).toBe(false);
});

it("launches the default entry on a stable graph and reclaims it when that child exits", () => {
  // The child is a Node fixture, not a real Electron app. Only the fixture's
  // own output is changed after startup and before its first dynamic import.
  const root = fixture();
  fs.mkdirSync(path.join(root, "scripts"));
  for (const file of ["start-electron.mjs", "renderer-session.mjs", "child-process-lifecycle.mjs", "electron-launch-env.mjs"]) {
    fs.copyFileSync(new URL(file, import.meta.url), path.join(root, "scripts", file));
  }
  fs.mkdirSync(path.join(root, "node_modules/electron"), { recursive: true });
  fs.writeFileSync(path.join(root, "node_modules/electron/index.js"), "module.exports = process.execPath");
  fs.writeFileSync(path.join(root, "package.json"), JSON.stringify({ type: "module", main: "entry.mjs" }));
  fs.writeFileSync(path.join(root, "entry.mjs"), [
    'import fs from "node:fs"',
    'const url = new URL("./assets/app-abcd1234.js", process.env.OXLYC_RENDERER_URL)',
    'const app = await import(url.href)',
    'fs.unlinkSync("./dist/' + lazy + '")',
    'console.log((await app.load()).version)',
  ].join("\n"));
  const result = spawnSync(process.execPath, ["scripts/start-electron.mjs"], {
    cwd: root, encoding: "utf8", windowsHide: true, timeout: 10000,
    env: { SystemRoot: process.env.SystemRoot, OXLYC_SETTINGS_DIR: root, OXLYC_FORCE_GPU: "1", OXLYC_SKIP_UTF8_CONSOLE: "1" },
  });
  expect(result.status, result.stderr).toBe(0);
  expect(result.stdout.trim()).toBe("original");
  expect(fs.readdirSync(path.join(root, ".tmp"))).toEqual([]);
});
