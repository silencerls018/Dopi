import { spawn } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { afterEach, expect, it, vi } from "vitest";
import { createProject, projectDirById } from "../projects/repository";
import { workspaceProjectFile } from "../workspace/workspacePaths";
import { createDiskGateway } from "./gateway";
import { addNodes } from "./canvasGraph";

// Hold a real second process at the final manifest rename. This makes a TOCTOU
// regression deterministic: both writers have already observed the same baseline.
const worker = `
  const fs = require('node:fs')
  const path = require('node:path')
  const { createDiskGateway } = require('./electron/capabilityCore/gateway.ts')
  const { addNodes } = require('./electron/capabilityCore/canvasGraph.ts')
  async function main() {
    const gateway = createDiskGateway(process.env.FIXTURE_PROJECT_ID)
    const before = await gateway.readDoc()
    const after = addNodes(before, [{kind: 'image', title: 'writer'}]).snapshot
    const rename = fs.renameSync
    fs.renameSync = function(from, to) {
      if (path.resolve(to) === path.resolve(process.env.FIXTURE_MANIFEST)) {
        fs.writeFileSync(process.env.FIXTURE_READY, 'ready')
        const stop = Date.now() + 15000
        const sleeper = new Int32Array(new SharedArrayBuffer(4))
        while (!fs.existsSync(process.env.FIXTURE_RELEASE)) {
          if (Date.now() > stop) throw new Error('test coordinator timed out')
          Atomics.wait(sleeper, 0, 0, 15)
        }
        if (process.env.FIXTURE_CRASH === 'yes') process.exit(42)
      }
      rename(from, to)
    }
    await gateway.apply(after, before)
  }
  main().catch(error => { console.error(error); process.exitCode = 1 })
`;

const roots: string[] = [];
afterEach(() => {
  vi.unstubAllEnvs();
  for (const root of roots.splice(0)) fs.rmSync(root, { recursive: true, force: true, maxRetries: 3 });
});

it.each([false, true])(
  "arbitrates competing headless writes and recovers an exited owner (crash=%s)",
  async (crash) => {
    const base = path.resolve(".tmp");
    fs.mkdirSync(base, { recursive: true });
    const root = fs.mkdtempSync(path.join(base, "canvas-gateway-"));
    roots.push(root);
    vi.stubEnv("OXLYC_SETTINGS_DIR", path.join(root, "settings"));
    vi.stubEnv("OXLYC_PROJECTS_DIR", path.join(root, "projects"));
    const id = createProject({ name: "竞争测试" }).id;
    const other = createDiskGateway(createProject({ name: "独立项目" }).id);
    const contender = createDiskGateway(id);
    const before = await contender.readDoc();
    const next = addNodes(before, [{ kind: "image", title: "contender" }]).snapshot;
    const ready = path.join(root, "ready"),
      release = path.join(root, "release");
    const child = spawn(process.execPath, ["--require", "tsx/cjs", "-e", worker], {
      cwd: path.resolve(__dirname, "../.."),
      env: {
        ...process.env,
        FIXTURE_PROJECT_ID: id,
        FIXTURE_MANIFEST: workspaceProjectFile(projectDirById(id)!),
        FIXTURE_READY: ready,
        FIXTURE_RELEASE: release,
        FIXTURE_CRASH: crash ? "yes" : "no",
      },
      windowsHide: true,
      stdio: ["ignore", "ignore", "pipe"],
    });
    let stderr = "";
    child.stderr.on("data", (chunk) => {
      stderr += String(chunk);
    });
    const exited = new Promise<number | null>((resolve, reject) => {
      child.once("error", reject);
      child.once("close", resolve);
    });
    try {
      await Promise.race([
        vi.waitFor(() => expect(fs.existsSync(ready)).toBe(true), { timeout: 12000 }),
        exited.then((code) => {
          throw new Error("Worker stopped early " + code + " " + stderr);
        }),
      ]);
      await expect(contender.apply(next, before)).rejects.toThrow("写入冲突");
      const otherBefore = await other.readDoc();
      await other.apply(addNodes(otherBefore, [{ kind: "text", title: "other" }]).snapshot, otherBefore);
      expect((await other.readDoc()).nodes[0].title).toBe("other");
      expect((await contender.readDoc()).nodes).toEqual([]);
    } finally {
      fs.writeFileSync(release, "continue");
      expect(await exited, stderr).toBe(crash ? 42 : 0);
    }
    if (crash) await contender.apply(next, before);
    else await expect(contender.apply(next, before)).rejects.toThrow("画布已变化");
    expect((await contender.readDoc()).nodes.map((node) => node.title)).toEqual([crash ? "contender" : "writer"]);
  },
  30000,
);
