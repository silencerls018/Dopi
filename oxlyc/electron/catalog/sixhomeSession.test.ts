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
  readCatalog: () => ({ apiKeysByVendor: {} }),
  upsertModelCatalogVendorApiKey: state.upsertApiKey,
  clearModelCatalogVendorApiKey: state.clearApiKey,
}));

import { ensureSixhomeSession, readSixhomeCredentials, sixhomeLogout, sixhomeStatus, writeSixhomeCredentials } from "./sixhomeSession";
import { sixhomeConnectionStatus, restoreSixhomeConnection, sixhomeLoginRequest, sixhomeLogoutRequest } from "./sixhomeLoginIpc";

const LOGIN_PAGE = `<html><body><form action="/loginact" method="post">
  <input type="text" name="username" /><input type="password" name="password" /></form></body></html>`;

beforeEach(() => {
  vi.clearAllMocks();
  state.fetch.mockReset();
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
    arrayBuffer: async () => Buffer.from(`<html><form id="addform"></form></html>`, "utf8"),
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

  it("会话仍有效但系统钥匙串锁定时，提示暂时不能使用自动续登", async () => {
    await writeSixhomeCredentials("saved", "secret");
    state.encryptionAvailable = false;
    await expect(sixhomeConnectionStatus()).resolves.toMatchObject({ loggedIn: true, hasCredentials: true, connectionState: "locked" });
    expect(state.decrypt).not.toHaveBeenCalled();
  });

  it("新账号加密失败时不能留下旧账号用于下次续登", async () => {
    await writeSixhomeCredentials("previous", "secret");
    state.encrypt.mockRejectedValueOnce(new Error("locked"));
    mockLoginResponse({ status: "0" });
    await expect(sixhomeLoginRequest({ username: "next", password: "new", remember: true }))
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
    expect(state.fetch).toHaveBeenCalledWith(expect.any(String), expect.objectContaining({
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
    expect(state.fetch).toHaveBeenCalledTimes(3);
    expect(state.decrypt).toHaveBeenCalledOnce();
  });

  it("未保存密码时启动不联网，有密码时设置和任务共享续登并恢复模型", async () => {
    expect(await restoreSixhomeConnection()).toBe(false);
    expect(state.fetch).not.toHaveBeenCalled();
    await writeSixhomeCredentials("saved", "secret");
    state.fetch.mockResolvedValueOnce(new Response(LOGIN_PAGE));
    mockLoginResponse({ status: "0" });
    const [status, mode] = await Promise.all([sixhomeConnectionStatus(), ensureSixhomeSession()]);
    expect(status).toMatchObject({ loggedIn: true, hasCredentials: true, catalogChanged: true });
    expect(mode).toBe("password");
    expect(state.fetch).toHaveBeenCalledTimes(3);
    expect(state.upsertApiKey).toHaveBeenCalledOnce();
    expect(state.encrypt).toHaveBeenCalledOnce();
  });

  it.each([403, 429, 500, 200, 0])("异常响应 %i 不发密码、不撤掉模型", async status => {
    await writeSixhomeCredentials("saved", "secret");
    if (status) state.fetch.mockResolvedValueOnce(new Response("<html>gateway</html>", { status }));
    else state.fetch.mockRejectedValueOnce(new Error("timeout"));
    await expect(sixhomeConnectionStatus()).resolves.toMatchObject({
      loggedIn: false, hasCredentials: true, connectionState: "unavailable", catalogChanged: false,
    });
    expect(state.fetch).toHaveBeenCalledOnce();
    expect(state.clearApiKey).not.toHaveBeenCalled();
    expect(state.decrypt).not.toHaveBeenCalled();
  });

  it("密码失效时提示重新登录，多次刷新不会反复提交", async () => {
    await writeSixhomeCredentials("saved", "secret");
    state.fetch.mockResolvedValueOnce(new Response(LOGIN_PAGE));
    mockLoginResponse({ status: "1" });
    state.fetch.mockResolvedValueOnce(new Response(LOGIN_PAGE));
    for (let i = 0; i < 2; i++) expect((await sixhomeStatus()).connectionState).toBe("rejected");
    expect(state.fetch).toHaveBeenCalledTimes(3);
    mockLoginResponse({ status: "0" });
    expect((await sixhomeLoginRequest({ username: "new", password: "changed" })).ok).toBe(true);
  });

  it("登录返回成功但会话仍无效时不显示已登录", async () => {
    await writeSixhomeCredentials("saved", "secret");
    state.fetch.mockResolvedValueOnce(new Response(LOGIN_PAGE));
    mockLoginResponse({ status: "0" });
    state.fetch.mockResolvedValueOnce(new Response(LOGIN_PAGE));
    expect((await sixhomeConnectionStatus()).connectionState).toBe("unconfirmed");
    expect(state.upsertApiKey).not.toHaveBeenCalled();
  });

  it("在途自动登录返回后才完成清理，避免退出后恢复会话", async () => {
    await writeSixhomeCredentials("saved", "secret");
    state.fetch.mockResolvedValueOnce(new Response(LOGIN_PAGE));
    let finish!: (value: Response) => void;
    state.fetch.mockImplementationOnce(() => new Promise(resolve => { finish = resolve; }));
    const pending = sixhomeConnectionStatus();
    await vi.waitFor(() => expect(finish).toBeTypeOf("function"));
    const logout = sixhomeLogoutRequest();
    expect(state.clearStorageData).not.toHaveBeenCalled();
    finish(new Response(JSON.stringify({ status: "0" })));
    await Promise.all([pending, logout]);
    expect(readSixhomeCredentials()).toBeNull();
    expect(state.upsertApiKey).not.toHaveBeenCalled();
    expect(state.clearStorageData).toHaveBeenCalledOnce();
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
