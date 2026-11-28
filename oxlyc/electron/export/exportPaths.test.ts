import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { ensureExportDirs } from "./exportPaths";

const tempRoots: string[] = [];

afterEach(() => {
  for (const root of tempRoots.splice(0)) {
    fs.rmSync(root, { recursive: true, force: true });
  }
});

function makeTempDir(): string {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "oxlyc-export-paths-test-"));
  tempRoots.push(dir);
  return dir;
}

describe("ensureExportDirs", () => {
  it("creates and returns the project exports and .oxlyc/jobs directories", () => {
    const projectDir = makeTempDir();

    const dirs = ensureExportDirs(projectDir);

    expect(dirs).toEqual({
      exportsDir: path.join(projectDir, "exports"),
      cacheDir: path.join(projectDir, ".oxlyc", "jobs"),
    });
    expect(fs.statSync(dirs.exportsDir).isDirectory()).toBe(true);
    expect(fs.statSync(dirs.cacheDir).isDirectory()).toBe(true);
  });
});
