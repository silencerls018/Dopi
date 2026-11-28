import { beforeEach, describe, expect, it, vi } from "vitest";
import { compareVersions } from "./libtvRelease";
import { libtvStatus } from "./libtvLoginIpc";

const mocks = vi.hoisted(() => ({ cli: vi.fn(), release: vi.fn() }));
vi.mock("./libtvCli", () => ({ resolveLibtvBin: () => "libtv", runLibtvCli: mocks.cli }));
vi.mock("./libtvRelease", async importOriginal => ({
  ...await importOriginal<typeof import("./libtvRelease")>(), getLibtvRelease: mocks.release,
}));

describe("LibTV version gating", () => {
  it("requires an update for an older CLI", () => {
    expect(compareVersions("1.0.2", "1.1.3")).toBeLessThan(0);
  });

  it("accepts the required and newer CLI versions", () => {
    expect(compareVersions("1.1.3", "1.1.3")).toBe(0);
    expect(compareVersions("1.2.0", "1.1.3")).toBeGreaterThan(0);
  });
});

describe("LibTV status with the official release channel", () => {
  beforeEach(() => { vi.resetAllMocks(); });
  const installed = (version: string, account: unknown = { user: { nickname: "Creator" } }, code = 0) => {
    mocks.cli.mockImplementation(async (args: string[]) => ({ code: args[0] === "--version" ? 0 : code, stdout: args[0] === "--version" ? version : JSON.stringify(account), stderr: "" }));
  };

  it("offers the newly published update", async () => {
    installed("1.1.3");
    mocks.release.mockResolvedValue({ version: "1.2.0" });
    expect(await libtvStatus()).toMatchObject({ installed: true, needsUpdate: false, updateAvailable: true, latestVersion: '1.2.0', loggedIn: true, version: "1.1.3" });
    expect(mocks.cli).toHaveBeenCalledTimes(2);
  });

  it("keeps a supported installation usable during a release-channel outage", async () => {
    installed("1.1.3");
    mocks.release.mockRejectedValue(new Error("offline"));
    expect(await libtvStatus()).toMatchObject({ installed: true, loggedIn: true, needsUpdate: false, account: "Creator" });
  });

  it("still requires the minimum protocol when the release channel is offline", async () => {
    installed("1.0.2");
    mocks.release.mockRejectedValue(new Error("offline"));
    expect(await libtvStatus()).toMatchObject({ needsUpdate: true, loggedIn: false });
  });

  it("does not downgrade a newer installed version", async () => {
    installed("1.3.0");
    mocks.release.mockResolvedValue({ version: "1.2.0" });
    expect(await libtvStatus()).toMatchObject({ needsUpdate: false, loggedIn: true });
  });

  it("rejects failed account reads even when the output contains account fields", async () => {
    installed("1.1.3", { user: { nickname: "stale" } }, 1);
    mocks.release.mockResolvedValue({ version: "1.1.3" });
    expect(await libtvStatus()).toMatchObject({ loggedIn: false, account: "" });
  });

  it("does not interpret null account JSON keys as an authenticated session", async () => {
    installed("1.1.3", { user: null, activeAccount: null });
    mocks.release.mockResolvedValue({ version: "1.1.3" });
    expect(await libtvStatus()).toMatchObject({ loggedIn: false });
  });
});
