// 6home **登出**的回归测试。
//
// 根因（2026-11-01 用户实测「点退出登录没反应」）：登出只删了 credentials.json + 哨兵，
// **没清分区里的会话 cookie** → 探活照样打得到创建页 → 状态还是「已登录」，
// 抽屉刷新时还会把哨兵补回来 → 用户点完像什么都没发生。
// 修复：`sixhomeLogout()` 必须把分区里 6home 的 cookie 一起清掉。
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

const state = vi.hoisted(() => ({
  root: "",
  cookies: { get: vi.fn(), remove: vi.fn() },
  clearStorageData: vi.fn(),
  fetch: vi.fn(),
  encryptionAvailable: true,
  encrypt: vi.fn(async (value: string) => Buffer.from(value).reverse()),
  decrypt: vi.fn(async (bytes: Buffer) => ({ result: Buffer.from(bytes).reverse().toString(), shouldReEncrypt: false })),
  upsertApiKey: vi.fn(async () => undefined),
  clearApiKey: vi.fn(),
}));

vi.mock("electron", () => ({
  safeStorage: { getSelectedStorageBackend: () => "gnome_libsecret",
    isAsyncEncryptionAvailable: async () => state.encryptionAvailable,
    encryptStringAsync: state.encrypt, decryptStringAsync: state.decrypt },
  session: {
    fromPartition: () => ({
      cookies: state.cookies,
      clearStorageData: state.clearStorageData,
      fetch: state.fetch,
    }),
  },
}));

vi.mock("../settings/settingsRoot", () => ({ getSettingsRoot: () => state.root }));
vi.mock("./catalogStore", () => ({
  upsertModelCatalogVendorApiKey: state.upsertApiKey,
  clearModelCatalogVendorApiKey: state.clearApiKey,
}));

import { ensureSixhomeSession, readSixhomeCredentials, sixhomeLogout, sixhomeStatus, writeSixhomeCredentials } from "./sixhomeSession";
import { sixhomeLoginRequest, sixhomeLogoutRequest } from "./sixhomeLoginIpc";

const LOGIN_PAGE = `<html><body><form action="/loginact" method="post">
  <input type="text" name="username" /><input type="password" name="password" /></form></body></html>`;

beforeEach(() => {
  vi.clearAllMocks();
  state.encryptionAvailable = true;
  state.root = fs.mkdtempSync(path.join(os.tmpdir(), "oxlyc-sixhome-session-"));
  state.cookies.get.mockResolvedValue([
    { name: "SESSION", url: "https://createus.6home.cn/" },
    { name: "other", url: "https://createus.6home.cn/" },
  ]);
  state.cookies.remove.mockResolvedValue(undefined);
  state.clearStorageData.mockResolvedValue(undefined);
  state.fetch.mockResolvedValue({
    status: 200,
    url: "https://createus.6home.cn/cretevideoTask/addorupdate",
    headers: { get: () => "text/html" },
    arrayBuffer: async () => Buffer.from("<html>ok</html>", "utf8"),
  });
});

afterEach(() => {
  try {
    fs.rmSync(state.root, { recursive: true, force: true });
  } catch {
    /* best-effort */
  }
});

function mockLoginResponse(payload: object): void {
  state.fetch.mockResolvedValueOnce(new Response(JSON.stringify(payload), { status: 200 }));
}

describe("6home 账号登录", () => {
  it("使用登录会话启用模型，登出后清除连接标记", async () => {
    mockLoginResponse({ status: "0" });
    await expect(sixhomeLoginRequest({ username: " example ", password: "a+b&c", remember: true }))
      .resolves.toEqual({ ok: true, loggedIn: true, hasCredentials: true, mode: "http" });
    expect(state.fetch).toHaveBeenCalledWith("https://createus.6home.cn/loginact", expect.objectContaining({
      method: "POST",
      body: "username=example&password=a%2Bb%26c",
      redirect: "error",
    }));
    expect(readSixhomeCredentials()).toMatchObject({ username: "example", enc: "safeStorage" });
    expect(state.upsertApiKey).toHaveBeenCalledWith("sixhome", { apiKey: "sixhome-session", enabled: true });

    state.fetch.mockResolvedValueOnce({ status: 200, url: "https://createus.6home.cn/login", headers: new Headers(),
      arrayBuffer: async () => Buffer.from(LOGIN_PAGE) });
    await expect(sixhomeLogoutRequest()).resolves.toEqual({ ok: true, loggedIn: false });
    expect(state.clearApiKey).toHaveBeenCalledWith("sixhome");
  });

  it("无系统加密时保留会话，不存密码", async () => {
    state.encryptionAvailable = false;
    mockLoginResponse({ status: "0" });
    await expect(sixhomeLoginRequest({ username: "example", password: "example", remember: true }))
      .resolves.toMatchObject({ ok: true, hasCredentials: false });
    expect(readSixhomeCredentials()).toBeNull();
  });

  it("账号被拒绝时不保存密码或启用模型", async () => {
    mockLoginResponse({ status: "1" });
    await expect(sixhomeLoginRequest({ username: "example", password: "example" })).rejects.toThrow("6home 登录失败");
    expect(readSixhomeCredentials()).toBeNull();
    expect(state.upsertApiKey).not.toHaveBeenCalled();
  });

  it.each(["safeStorage", "plain"])("可用旧版 %s 记录续登，续登成功后只保存密文", async enc => {
    const saved = enc === "plain" ? "prior-secret" : Buffer.from("prior-secret").reverse().toString("base64");
    fs.mkdirSync(path.join(state.root, "sixhome"));
    fs.writeFileSync(path.join(state.root, "sixhome", "credentials.json"), JSON.stringify({
      username: "old", password: saved, enc,
    }));
    state.fetch.mockResolvedValueOnce(new Response(LOGIN_PAGE, { status: 401 }));
    mockLoginResponse({ status: "0" });
    await expect(ensureSixhomeSession()).resolves.toBe("password");
    expect(state.fetch).toHaveBeenLastCalledWith(expect.any(String), expect.objectContaining({
      body: "username=old&password=prior-secret",
    }));
    expect(readSixhomeCredentials()).toMatchObject({ username: "old", enc: "safeStorage" });
    expect(readSixhomeCredentials()?.password).not.toContain("prior-secret");
  });

  it("登出后不允许延迟返回的加密操作恢复登录", async () => {
    let finish!: (encrypted: Buffer) => void;
    state.encrypt.mockImplementationOnce(() => new Promise(resolve => { finish = resolve; }));
    const write = writeSixhomeCredentials("someone", "secret");
    await vi.waitFor(() => expect(finish).toBeTypeOf("function"));
    await sixhomeLogout();
    finish(Buffer.from("cipher"));
    await expect(write).rejects.toThrow("登录已变更");
    expect(readSixhomeCredentials()).toBeNull();
  });

  it("并发生成共用一次续登，避免重复请求和互相取消", async () => {
    await writeSixhomeCredentials("someone", "secret");
    state.fetch.mockResolvedValueOnce(new Response(LOGIN_PAGE, { status: 401 }));
    mockLoginResponse({ status: "0" });
    await expect(Promise.all([ensureSixhomeSession(), ensureSixhomeSession()])).resolves.toEqual(["password", "password"]);
    expect(state.fetch).toHaveBeenCalledTimes(2);
    expect(state.decrypt).toHaveBeenCalledOnce();
  });

  it("系统钥匙串临时锁定时保留原密文，不发起续登", async () => {
    await writeSixhomeCredentials("someone", "secret");
    const previous = readSixhomeCredentials();
    state.encryptionAvailable = false;
    state.fetch.mockResolvedValueOnce(new Response(LOGIN_PAGE, { status: 401 }));
    await expect(ensureSixhomeSession()).rejects.toThrow("请重新登录");
    expect(readSixhomeCredentials()).toEqual(previous);
    expect(state.fetch).toHaveBeenCalledOnce();
    expect(state.decrypt).not.toHaveBeenCalled();
  });
});

describe("6home 登出：必须把会话 cookie 一起清掉", () => {
  it("清凭据 + 逐个删 cookie + 按 origin 清一遍", async () => {
    await writeSixhomeCredentials("someone", "secret");
    expect(readSixhomeCredentials()).not.toBeNull();

    await sixhomeLogout();

    expect(readSixhomeCredentials()).toBeNull();
    expect(state.cookies.get).toHaveBeenCalledWith({ url: "https://createus.6home.cn" });
    expect(state.cookies.remove).toHaveBeenCalledTimes(2);
    expect(state.cookies.remove).toHaveBeenCalledWith("https://createus.6home.cn", "SESSION");
    expect(state.clearStorageData).toHaveBeenCalledWith({
      storages: ["cookies"],
      origin: "https://createus.6home.cn",
    });
  });

  it("删 cookie 失败也不该让登出失败（凭据已清就算退成功）", async () => {
    state.cookies.get.mockRejectedValue(new Error("partition unavailable"));
    await expect(sixhomeLogout()).resolves.toBeUndefined();
  });

  it("登出后探活看到登录页 → loggedIn=false（卡片会翻回登录表单）", async () => {
    state.fetch.mockResolvedValue({
      status: 302,
      url: "https://createus.6home.cn/login",
      headers: { get: () => "text/html" },
      arrayBuffer: async () => Buffer.from(LOGIN_PAGE, "utf8"),
    });
    const status = await sixhomeStatus();
    expect(status.loggedIn).toBe(false);
    expect(status.method).toBe("none");
  });

  it("cookie 还在 → 探活仍算已登录（说明「只删凭据」为什么不算登出）", async () => {
    const status = await sixhomeStatus();
    expect(status.loggedIn).toBe(true);
    expect(status.method).toBe("session");
  });
});
