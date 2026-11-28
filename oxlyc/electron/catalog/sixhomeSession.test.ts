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
  upsertApiKey: vi.fn(),
  clearApiKey: vi.fn(),
}));

vi.mock("electron", () => ({
  safeStorage: { getSelectedStorageBackend: () => "gnome_libsecret", encryptString: () => Buffer.from("encrypted") },
  session: {
    fromPartition: () => ({
      cookies: state.cookies,
      clearStorageData: state.clearStorageData,
      fetch: state.fetch,
    }),
  },
}));

vi.mock("../settings/settingsRoot", () => ({ getSettingsRoot: () => state.root }));
vi.mock("./secrets", () => ({ isSafeStorageAvailable: () => state.encryptionAvailable }));
vi.mock("./catalogStore", () => ({
  upsertModelCatalogVendorApiKey: state.upsertApiKey,
  clearModelCatalogVendorApiKey: state.clearApiKey,
}));

import { readSixhomeCredentials, sixhomeLogout, sixhomeStatus, writeSixhomeCredentials } from "./sixhomeSession";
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
});

describe("6home 登出：必须把会话 cookie 一起清掉", () => {
  it("清凭据 + 逐个删 cookie + 按 origin 清一遍", async () => {
    writeSixhomeCredentials("someone", "secret");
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
