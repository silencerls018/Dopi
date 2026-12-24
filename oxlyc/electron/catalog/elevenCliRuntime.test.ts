import { EventEmitter } from "node:events";
import { existsSync, mkdtempSync, readFileSync, rmSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { PassThrough } from "node:stream";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { elevenCliEnv } from "./elevenCliProcess";
import { elevenCliLogin, elevenCliCancelLogin, elevenCliIdentity, runElevenCli } from "./elevenCliRuntime";

const mocks = vi.hoisted(() => ({ spawn: vi.fn(), setup: vi.fn(), ready: vi.fn(), root: "" }));
vi.mock("node:child_process", () => ({ spawn: mocks.spawn }));
vi.mock("./elevenCliInstall", () => ({
  ELEVEN_CLI_VERSION: "1.21.0",
  ensureElevenCli: mocks.setup,
  elevenCliInstalled: mocks.ready,
  verifiedElevenCliBinary: async () => path.join(mocks.root, "elevenlabs"),
}));

function processStub() {
  const events = new EventEmitter();
  return Object.assign(events, {
    kill: vi.fn(() => events.emit("close", null)),
    stdout: new PassThrough(),
    stderr: new PassThrough(),
    stdin: new PassThrough(),
  });
}
function respond(data: unknown, code = 0) {
  mocks.spawn.mockImplementationOnce(() => {
    const proc = processStub();
    queueMicrotask(() => {
      proc.stdout.end(Buffer.isBuffer(data) ? data : Buffer.from(JSON.stringify(data)));
      proc.stderr.end("private information");
      proc.emit("close", code);
    });
    return proc;
  });
}
const status = (logged_in: boolean) => ({
  schemes: [
    { scheme: "API_KEY", logged_in: true },
    {
      scheme: "OAuth",
      logged_in,
      login_flow: "pkce",
      sources: [{ source: "keyring entry elevenlabs:OAuth", state: logged_in ? "active" : "missing" }],
    },
  ],
});

beforeEach(() => {
  mocks.root = mkdtempSync(path.join(os.tmpdir(), "Dopi ElevenLabs CLI - 测试 "));
  mocks.spawn.mockReset();
  mocks.setup.mockReset().mockResolvedValue(undefined);
  mocks.ready.mockReset().mockReturnValue(true);
});
afterEach(() => {
  elevenCliCancelLogin();
  rmSync(mocks.root, { recursive: true, force: true });
});

describe("ElevenLabs login", () => {
  it("skips network calls unless an installed CLI reports OAuth login", async () => {
    mocks.ready.mockReturnValueOnce(false);
    expect(await elevenCliIdentity()).toBeNull();
    expect(mocks.spawn).not.toHaveBeenCalled();
    respond(status(false));
    expect(await elevenCliIdentity()).toBeNull();
    expect(mocks.spawn).toHaveBeenCalledTimes(1);
    expect(mocks.spawn.mock.calls[0][1]).toEqual(["auth", "status", "--json"]);
  });

  it("rejects an environment credential shadowing a browser login before asking for user details", async () => {
    const response = status(true);
    response.schemes[1].sources = [
      { source: "ELEVENLABS_API_KEY env var", state: "active" },
      { source: "keyring entry elevenlabs:OAuth", state: "shadowed" },
    ];
    respond(response);
    await expect(elevenCliIdentity()).rejects.toThrow("授权来源");
    expect(mocks.spawn).toHaveBeenCalledTimes(1);
  });

  it("separates workspaces, keeps the identity independent of email and returns a masked label", async () => {
    const identity = (workspace: string, email: string) => {
      respond(status(true));
      respond({ user_id: "user", workspace_id: workspace, email });
      return elevenCliIdentity();
    };
    const first = await identity("a", "sample@example.com");
    const changed = await identity("a", "changed@example.com");
    const another = await identity("b", "sample@example.com");
    expect(first?.label).toBe("s***@example.com");
    expect(first?.id).toBe(changed?.id);
    expect(first?.id).not.toBe(another?.id);
    expect(JSON.stringify(first)).not.toContain("sample");
  });

  it("treats an expired login differently from missing permission or unreachable server", async () => {
    respond(status(true));
    respond({ error: { code: 401 } }, 1);
    expect(await elevenCliIdentity()).toBeNull();
    respond(status(true));
    respond({ error: { code: 403 } }, 1);
    await expect(elevenCliIdentity()).rejects.toThrow("权限");
    respond(status(true));
    respond({ error: { reason: "networkError", message: "private information" } }, 5);
    await expect(elevenCliIdentity()).rejects.toThrow("网络");
    respond(status(true));
    respond({ user_id: "user" });
    await expect(elevenCliIdentity()).rejects.toThrow("工作区");
  });

  it("reuses the login attempt and cancels the browser child without touching logout", async () => {
    const proc = processStub();
    mocks.spawn.mockReturnValueOnce(proc);
    const login = elevenCliLogin();
    expect(elevenCliLogin()).toBe(login);
    await vi.waitFor(() => expect(mocks.spawn).toHaveBeenCalledTimes(1));
    expect(mocks.spawn.mock.calls[0][1]).toEqual(["auth", "login"]);
    elevenCliCancelLogin();
    await expect(login).rejects.toThrow("取消");
    expect(proc.kill).toHaveBeenCalledOnce();
    expect(mocks.spawn).toHaveBeenCalledTimes(1);
  });

  it("does not launch a browser after cancellation during the installation", async () => {
    let finish!: () => void;
    mocks.setup.mockReturnValueOnce(
      new Promise<void>((resolve) => {
        finish = resolve;
      }),
    );
    const pending = elevenCliLogin();
    elevenCliCancelLogin();
    await expect(pending).rejects.toThrow("取消");
    finish();
    await Promise.resolve();
    expect(mocks.spawn).not.toHaveBeenCalled();
    respond({});
    await elevenCliLogin();
    expect(mocks.spawn).toHaveBeenCalledTimes(1);
  });
});

describe("ElevenLabs child process", () => {
  it("discards shell credentials, command overrides, inherited hooks and telemetry", () => {
    const env = elevenCliEnv({
      HOME: "/home/user",
      DISPLAY: ":0",
      ELEVENLABS_API_KEY: "old",
      ELEVENLABS_WIF_CONFIG: "old",
      ELEVENLABS_BASE_URL: "https://example.com",
      ELEVENLABS_INSECURE: "1",
      NODE_OPTIONS: "old",
      ELEVENLABS_PROFILE: "old",
      PATH: "old",
      BROWSER: "old",
      LD_PRELOAD: "old",
    });
    expect(env).toMatchObject({
      HOME: "/home/user",
      DISPLAY: ":0",
      ELEVENLABS_TELEMETRY: "off",
      ELEVENLABS_BASE_URL: "https://api.elevenlabs.io",
      ELEVENLABS_RETRIES: "0",
    });
    expect(env.ELEVENLABS_INSECURE).toBeUndefined();
    expect(Object.values(env)).not.toContain("old");
  });

  it("keeps piped input separate from argv, blocks ancestor .env files and preserves binary output", async () => {
    const bin = Buffer.from([0, 255, 127, 254, 0]);
    let directory = "",
      dotEnv = "",
      input = "";
    mocks.spawn.mockImplementationOnce((file, args, options) => {
      directory = options.cwd;
      dotEnv = readFileSync(path.join(directory, ".env"), "utf8");
      const proc = processStub();
      proc.stdin.on("data", (data) => {
        input += String(data);
      });
      queueMicrotask(() => {
        proc.stdout.write(bin);
        proc.emit("close", 0);
      });
      return proc;
    });
    const args = ["music", "compose", "--json", "-", "--no-retry"];
    expect(await runElevenCli(args, { stdin: "配乐" })).toEqual(bin);
    expect(mocks.spawn).toHaveBeenCalledWith(
      path.join(mocks.root, "elevenlabs"),
      args,
      expect.objectContaining({ shell: false, windowsHide: true }),
    );
    expect(input).toBe("配乐");
    expect(dotEnv).toBe("");
    expect(existsSync(directory)).toBe(false);
  });

  it("passes HTTP errors through only in HTTP mode and never leaks arbitrary errors", async () => {
    const response = Buffer.from("HTTP/1.1 429 Too Many Requests\r\n\r\n{}");
    respond(response, 1);
    expect(await runElevenCli(["models", "list"], { httpResponse: true })).toEqual(response);
    respond(response, 1);
    await expect(runElevenCli(["models", "list"])).rejects.toThrow("未确认");
    respond({ error: { message: "private information" } }, 1);
    await expect(runElevenCli(["models", "list"], { httpResponse: true })).rejects.not.toThrow("private information");
    await expect(runElevenCli(["models", "list", "--base-url=https://example.org"])).rejects.toThrow("连接设置");
    expect(mocks.spawn).toHaveBeenCalledTimes(3);
  });

  it("does not run cancelled tasks, limits output and stops a stalled process", async () => {
    const cancelled = new AbortController();
    cancelled.abort();
    await expect(runElevenCli(["music", "compose"], { signal: cancelled.signal })).rejects.toThrow("取消");
    expect(mocks.spawn).not.toHaveBeenCalled();
    respond(Buffer.alloc(32));
    await expect(runElevenCli(["music", "compose"], { maxBytes: 10 })).rejects.toThrow("过大");
    const child = processStub();
    mocks.spawn.mockReturnValueOnce(child);
    await expect(runElevenCli(["music", "compose"], { timeoutMs: 5 })).rejects.toThrow("超时");
    expect(child.kill).toHaveBeenCalledOnce();
  });
});
