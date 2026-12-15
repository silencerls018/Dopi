import { EventEmitter } from "node:events";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { runLibtvCli } from "./libtvProcess";

const mocks = vi.hoisted(() => ({
  spawn: vi.fn(),
  resolveProxy: vi.fn(),
  readProxyPrefs: vi.fn(),
}));
vi.mock("electron", () => ({ session: { defaultSession: { resolveProxy: mocks.resolveProxy } } }));
vi.mock("../proxySettings", () => ({ readProxyPrefs: mocks.readProxyPrefs }));
vi.mock("node:child_process", () => ({ spawn: mocks.spawn }));
vi.mock("node:fs", async (importOriginal) => ({
  ...await importOriginal<typeof import("node:fs")>(),
  mkdirSync: vi.fn(),
}));

beforeEach(() => {
  vi.resetAllMocks();
  for (const key of ["HTTPS_PROXY", "https_proxy", "HTTP_PROXY", "http_proxy", "ALL_PROXY", "all_proxy"]) {
    vi.stubEnv(key, undefined);
  }
  mocks.readProxyPrefs.mockReturnValue({ mode: "system", customUrl: "" });
  mocks.spawn.mockImplementation(() => {
    const child = new EventEmitter();
    queueMicrotask(() => child.emit("close", 0));
    return child;
  });
});
afterEach(() => { vi.unstubAllEnvs(); });

describe("LibTV command proxy", () => {
  it.each([["login", "web", "--open"], ["account", "info"]].map(args => ({ args })))(
    "uses the system route for $args without proxying the local callback",
    async ({ args }) => {
      mocks.resolveProxy.mockResolvedValue("PROXY 127.0.0.1:10808; DIRECT");
      await runLibtvCli(args, { bin: "libtv" });
      expect(mocks.resolveProxy).toHaveBeenCalledWith("https://api2.liblib.art");
      expect(mocks.spawn).toHaveBeenCalledWith("libtv", args, expect.objectContaining({
        env: expect.objectContaining({
          NODE_USE_ENV_PROXY: "1", NODE_USE_SYSTEM_CA: "1",
          HTTPS_PROXY: "http://127.0.0.1:10808", NO_PROXY: expect.stringContaining("127.0.0.1"),
        }),
      }));
    },
  );

  it("honors the app's proxy choices without modifying the parent environment", async () => {
    vi.stubEnv("HTTPS_PROXY", "http://inherited.test:1080");
    mocks.readProxyPrefs.mockReturnValue({ mode: "custom", customUrl: "http://proxy.test:3128" });
    await runLibtvCli(["account", "info"], { bin: "libtv" });
    expect(mocks.spawn.mock.lastCall?.[2].env).toMatchObject({
      HTTPS_PROXY: "http://proxy.test:3128", NODE_USE_ENV_PROXY: "1",
    });
    mocks.readProxyPrefs.mockReturnValue({ mode: "off", customUrl: "http://proxy.test:3128" });
    await runLibtvCli(["account", "info"], { bin: "libtv" });
    expect(mocks.spawn.mock.lastCall?.[2].env).toMatchObject({ NO_PROXY: "*", NODE_USE_ENV_PROXY: "0" });
    expect(mocks.spawn.mock.lastCall?.[2].env.HTTPS_PROXY).toBeUndefined();
    expect(mocks.resolveProxy).not.toHaveBeenCalled();
    expect(process.env.HTTPS_PROXY).toBe("http://inherited.test:1080");
  });
});
