import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { installWindowsDreamina } from "./dreaminaWindowsInstall";
import { resolveDreaminaBin } from "./dreaminaCli";
import { dreaminaInstall } from "./dreaminaLoginIpc";

const fixture = vi.hoisted(() => ({ fetch: vi.fn(), run: vi.fn() }));
vi.mock("../hardenedFetch", () => ({ hardenedFetch: fixture.fetch }));
vi.mock("./dreaminaCli", async (original) => ({
  ...await original<typeof import("./dreaminaCli")>(), runDreaminaCli: fixture.run,
}));

describe.skipIf(process.arch !== "x64")("Windows native Dreamina installation", () => {
  let home: string, target: string;
  beforeEach(() => {
    home = fs.mkdtempSync(path.join(os.tmpdir(), "dreamina-install-"));
    vi.spyOn(os, "homedir").mockReturnValue(home);
    vi.stubEnv("DREAMINA_INSTALL_DIR", path.join(home, "组件 bin"));
    vi.stubEnv("DREAMINA_CLI_INSTALL_DIR", "");
    vi.stubEnv("DREAMINA_BIN", "");
    vi.stubEnv("JIMENG_BIN", "");
    vi.stubEnv("PATH", "");
    target = path.join(home, "组件 bin", "dreamina.exe");
    const binary = Buffer.alloc(128);
    binary.write("MZ"); binary.writeUInt32LE(80, 60); binary.writeUInt32LE(0x4550, 80); binary.writeUInt16LE(0x8664, 84);
    fixture.fetch.mockReset().mockImplementation(async (url: string) => ({ bytes: url.endsWith(".exe") ? binary
      : Buffer.from(url.endsWith("version.json") ? '{"version":"1.4.22"}' : "# Dreamina") }));
    fixture.run.mockReset().mockResolvedValue({ code: 0, stdout: '{\n  "version": "1.4.22"\n}\n', stderr: "" });
  });
  afterEach(() => {
    vi.restoreAllMocks(); vi.unstubAllEnvs();
    fs.rmSync(home, { recursive: true, force: true });
  });

  it("publishes the verified exe and official metadata in the same layout as the upstream installer", async () => {
    await installWindowsDreamina();
    expect(fs.readdirSync(path.dirname(target))).toEqual(["dreamina.exe"]);
    expect(JSON.parse(fs.readFileSync(path.join(home, ".dreamina_cli/version.json"), "utf8")).version).toBe("1.4.22");
    expect(fs.readFileSync(path.join(home, ".dreamina_cli/dreamina/SKILL.md"), "utf8")).toBe("# Dreamina");
    if (process.platform === "win32") expect(resolveDreaminaBin()).toBe(target);
  });

  it("discards an incomplete release and allows retry without replacing an existing executable", async () => {
    fs.mkdirSync(path.dirname(target), { recursive: true }); fs.writeFileSync(target, "previous");
    fixture.run.mockResolvedValueOnce({ code: 1, stdout: "", stderr: "invalid" });
    await expect(installWindowsDreamina()).rejects.toThrow();
    expect(fs.readdirSync(path.dirname(target))).toEqual(["dreamina.exe"]);
    expect(fs.readFileSync(target, "utf8")).toBe("previous");
    await installWindowsDreamina();
    expect(fs.readFileSync(target).subarray(0, 2).toString()).toBe("MZ");
  });

  it.skipIf(process.platform !== "win32")("coalesces button clicks and locates official and PATH installations without restarting", async () => {
    const result = await Promise.all([dreaminaInstall(), dreaminaInstall()]);
    expect(result.every(r => r.ok)).toBe(true);
    expect(fixture.run).toHaveBeenCalledTimes(1);
    vi.stubEnv("DREAMINA_INSTALL_DIR", "");
    const binDir = path.join(home, "bin"); fs.mkdirSync(binDir);
    const stock = path.join(binDir, "dreamina.exe"); fs.renameSync(target, stock);
    expect(resolveDreaminaBin()).toBe(stock);
    fs.renameSync(stock, target);
    vi.stubEnv("PATH", path.dirname(target));
    expect(resolveDreaminaBin()).toBe(target);
    expect((await dreaminaInstall()).ok).toBe(true);
    expect(fixture.run).toHaveBeenCalledTimes(1);
  });
});
