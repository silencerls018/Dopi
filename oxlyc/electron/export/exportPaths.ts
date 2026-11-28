import fs from "node:fs";
import path from "node:path";

export function ensureExportDirs(projectDir: string): { exportsDir: string; cacheDir: string } {
  const resolvedProjectDir = path.resolve(projectDir);
  const exportsDir = path.join(resolvedProjectDir, "exports");
  const cacheDir = path.join(resolvedProjectDir, ".oxlyc", "jobs");
  fs.mkdirSync(exportsDir, { recursive: true });
  fs.mkdirSync(cacheDir, { recursive: true });
  return { exportsDir, cacheDir };
}
