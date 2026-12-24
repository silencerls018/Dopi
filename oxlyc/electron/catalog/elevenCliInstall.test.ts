import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { elevenCliInstalled, elevenCliPackage, ensureElevenCli, verifiedElevenCliBinary } from "./elevenCliInstall";

const mocked = vi.hoisted(() => ({ root: "", fetch: vi.fn() }));
vi.mock("../settings/settingsRoot", () => ({ getSettingsRoot: () => mocked.root }));
vi.mock("../hardenedFetch", () => ({ hardenedFetch: mocked.fetch }));
beforeEach(() => {
  mocked.root = fs.mkdtempSync(path.join(os.tmpdir(), "Dopi-component-"));
  mocked.fetch.mockReset();
});
afterEach(() => {
  fs.rmSync(mocked.root, { recursive: true, force: true });
});

it("resolves only the five published standalone native packages", () => {
  for (const platform of ["linux", "darwin", "win32"] as const) {
    for (const arch of ["arm64", "x64"] as const) {
      const pkg = elevenCliPackage(platform, arch);
      if (platform === "win32" && arch === "arm64") {
        expect(pkg).toBeNull();
        continue;
      }
      expect(pkg?.url).toMatch(
        /^https:\/\/registry\.npmjs\.org\/@elevenlabs\/cli-[\w-]+\/-\/cli-[\w-]+-1\.21\.0\.tgz$/,
      );
      expect(pkg?.binarySha256).toMatch(/^[a-f0-9]{64}$/);
      expect(Buffer.from(pkg!.sha512, "base64")).toHaveLength(64);
    }
  }
  expect(elevenCliPackage("linux", "ia32")).toBeNull();
});

it.skipIf(
  (process.arch !== "x64" && process.arch !== "arm64") || (process.platform === "win32" && process.arch !== "x64"),
)("rejects unverified bytes, leaves no partial installation and allows a retry", async () => {
  mocked.fetch.mockResolvedValue({ bytes: Buffer.from("invalid archive") });
  expect(elevenCliInstalled()).toBe(false);
  const start = ensureElevenCli();
  expect(ensureElevenCli()).toBe(start);
  await expect(start).rejects.toThrow("校验失败");
  expect(mocked.fetch).toHaveBeenCalledTimes(1);
  expect(elevenCliInstalled()).toBe(false);
  const pkg = elevenCliPackage()!;
  expect(fs.readdirSync(pkg.root)).toEqual([]);
  fs.writeFileSync(pkg.file, "bad");
  await expect(verifiedElevenCliBinary()).rejects.toThrow("未就绪");
  await expect(ensureElevenCli()).rejects.toThrow("校验失败");
  expect(fs.readFileSync(pkg.file, "utf8")).toBe("bad");
  expect(mocked.fetch).toHaveBeenCalledTimes(2);
});
