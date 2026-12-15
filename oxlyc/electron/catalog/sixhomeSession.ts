// 6home 会话层：**纯 HTTP，不开任何网页**。
//
// 登录就是一次普通的同源 form POST：POST /loginact（username/password）→ { status:'0' }，
// 服务端把会话 cookie 发回来。cookie 落在 Electron 的持久 session 分区（persist:sixhome）里，
// 之后所有请求（上传 / 提交 / 轮询）都走这个分区，cookie 自动带、自动存。
//
// 两种续登策略由用户自选（都不是浏览器）：
//   - 「记住账号密码」：账号密码用 safeStorage 加密存本机；掉线后用它自动重登（无人值守）。
//   - 「仅保留会话」  ：不存密码，只靠分区里的 cookie；掉线时提示重新登录。
//
// 为什么用分区 session 而不是自己维护 cookie 罐：Electron 的 session 自带 cookie jar（自动带/存）、
// 自带代理策略；掉线判据也只是「再打一次创建页，看是不是回登录页」。仓库里的既有用法见
// resources/music-workbench（session.fromPartition('persist:music-public').fetch(...)）。

import fs from "node:fs";
import path from "node:path";
import { safeStorage, session, type Session } from "electron";
import { getSettingsRoot } from "../settings/settingsRoot";
import { writeJsonFileAtomic } from "../jsonFile";
import {
  SIXHOME_BASE_URL,
  SIXHOME_ENDPOINTS,
  SIXHOME_SESSION_PARTITION,
  looksLikeLoggedOut,
  parseSixhomeLogin,
} from "./sixhomeContract";

/** 续登策略：记住密码（可自动续登） vs 仅保留会话（掉线需人工重登）。 */
export type SixhomeLoginMethod = "password" | "session";

export type SixhomeSessionStatus = {
  loggedIn: boolean;
  /** 是否存了账号密码（决定掉线后能不能自动续登）。 */
  hasCredentials: boolean;
  /** 当前会话是怎么来的。 */
  method: SixhomeLoginMethod | "none";
};

export type SixhomeCredentials = {
  username: string;
  /** safeStorage 加密后的 base64。plain 兼容定制版以前保存的记录。 */
  password: string;
  enc: "safeStorage" | "plain";
  updatedAt: string;
};

const sixhomeDir = (): string => path.join(getSettingsRoot(), "sixhome");
const credentialsFile = (): string => path.join(sixhomeDir(), "credentials.json");

/** 持久分区：cookie 落盘，掉线后若仍在有效期内无需重新登录。 */
export function sixhomeSession(): Session {
  return session.fromPartition(SIXHOME_SESSION_PARTITION);
}

function absoluteUrl(pathname: string): string {
  return new URL(pathname, SIXHOME_BASE_URL).toString();
}

/**
 * 走分区 session 的 fetch —— cookie 自动带上/存下。
 * multipart 的 body **自己拼字节**（不依赖 fetch 对 FormData 的支持差异），Content-Type 手工带 boundary。
 */
export async function sixhomeFetch(
  pathname: string,
  init: { method?: string; headers?: Record<string, string>; body?: Buffer | string; signal?: AbortSignal; redirect?: RequestRedirect } = {},
): Promise<{ status: number; finalUrl: string; contentType: string; bytes: Buffer }> {
  // body 交给 Chromium 时**不再整份复制**（此前 new Uint8Array(init.body).buffer 会把上传的
  // 字节整份再拷一遍——大图时白白多占一份内存）。
  // 这里用 zero-copy 的精确视图：Buffer 可能来自更大的 slab，必须带上 byteOffset/byteLength，
  // 否则会把整块 slab 一起发上去。
  const body =
    typeof init.body === "string"
      ? init.body
      : init.body
        ? (new Uint8Array(
            init.body.buffer as ArrayBuffer,
            init.body.byteOffset,
            init.body.byteLength,
          ) as unknown as BodyInit)
        : undefined;
  const response = await sixhomeSession().fetch(absoluteUrl(pathname), {
    method: init.method ?? "GET",
    headers: init.headers ?? {},
    body,
    credentials: "include",
    signal: init.signal,
    redirect: init.redirect,
  });
  const bytes = Buffer.from(await response.arrayBuffer());
  return {
    status: response.status,
    finalUrl: response.url || absoluteUrl(pathname),
    contentType: response.headers.get("content-type")?.split(";")[0]?.trim() ?? "",
    bytes,
  };
}

/** 拼 multipart/form-data 字节体（字段名与线上脚本一致：图=imgfile、音频=file）。 */
export function buildMultipartBody(
  fields: Record<string, string>,
  files: Array<{ field: string; fileName: string; contentType: string; bytes: Buffer }>,
): { body: Buffer; contentType: string } {
  const boundary = `----oxlycSixhome${Date.now().toString(36)}${Math.random().toString(36).slice(2, 10)}`;
  const chunks: Buffer[] = [];
  for (const [name, value] of Object.entries(fields)) {
    chunks.push(
      Buffer.from(
        `--${boundary}\r\nContent-Disposition: form-data; name="${name}"\r\n\r\n${value}\r\n`,
        "utf8",
      ),
    );
  }
  for (const file of files) {
    chunks.push(
      Buffer.from(
        `--${boundary}\r\nContent-Disposition: form-data; name="${file.field}"; filename="${file.fileName}"\r\n` +
          `Content-Type: ${file.contentType}\r\n\r\n`,
        "utf8",
      ),
    );
    chunks.push(file.bytes);
    chunks.push(Buffer.from("\r\n", "utf8"));
  }
  chunks.push(Buffer.from(`--${boundary}--\r\n`, "utf8"));
  return { body: Buffer.concat(chunks), contentType: `multipart/form-data; boundary=${boundary}` };
}

// ── 凭据存取（safeStorage 加密，与 API key 同一套） ────────────────────────────

export function readSixhomeCredentials(): SixhomeCredentials | null {
  try {
    const raw = JSON.parse(fs.readFileSync(credentialsFile(), "utf8")) as SixhomeCredentials;
    if (!raw || typeof raw.username !== "string" || typeof raw.password !== "string") return null;
    return raw;
  } catch {
    return null;
  }
}

// A logout or newer login invalidates pending keychain work.
let credentialRevision = 0;
let checkingSession: Promise<SixhomeLoginMethod> | undefined;

async function canUseKeychain(): Promise<boolean> {
  return await safeStorage.isAsyncEncryptionAvailable().catch(() => false)
    && (process.platform !== "linux" || safeStorage.getSelectedStorageBackend() !== "basic_text");
}

export async function writeSixhomeCredentials(username: string, password: string): Promise<void> {
  const trimmed = String(username || "").trim();
  if (!trimmed) throw new Error("请填写 6home 账号。");
  if (!password) throw new Error("请填写 6home 密码。");
  const revision = ++credentialRevision;
  const available = await canUseKeychain();
  if (revision !== credentialRevision) throw new Error("6home 登录已变更，请重新确认当前账号。");
  if (!available) {
    clearSixhomeCredentials();
    return;
  }
  const encrypted = await safeStorage.encryptStringAsync(password);
  if (revision !== credentialRevision) throw new Error("6home 登录已变更，请重新确认当前账号。");
  const record: SixhomeCredentials = {
    username: trimmed,
    password: encrypted.toString("base64"),
    enc: "safeStorage",
    updatedAt: new Date().toISOString(),
  };
  writeJsonFileAtomic(credentialsFile(), record);
}

export function clearSixhomeCredentials(): void {
  ++credentialRevision;
  checkingSession = undefined;
  try {
    fs.rmSync(credentialsFile(), { force: true });
  } catch {
    /* best-effort */
  }
}

async function decryptCredentials(record: SixhomeCredentials | null): Promise<{ username: string; password: string } | null> {
  if (!record) return null;
  if (record.enc === "safeStorage") {
    try {
      if (!(await canUseKeychain())) return null;
      const { result } = await safeStorage.decryptStringAsync(Buffer.from(record.password, "base64"));
      return { username: record.username, password: result };
    } catch {
      return null;
    }
  }
  return { username: record.username, password: record.password };
}

// ── 登录 / 探活 ──────────────────────────────────────────────────────────────

/** 当前会话是否已登录（打创建页看是不是回登录页）。 */
export async function sixhomeLoggedIn(): Promise<boolean> {
  const res = await sixhomeFetch(SIXHOME_ENDPOINTS.createPage, { signal: AbortSignal.timeout(8_000) });
  const text = res.bytes.toString("utf8");
  return res.status >= 200 && res.status < 300 && !looksLikeLoggedOut(res.status, res.finalUrl, text);
}

/**
 * 登录（方式唯一：账号密码 form POST）。
 * @param remember true = 记住账号密码（safeStorage 加密存本机，掉线自动续登）；
 *                 false = 仅保留本次会话（不落盘密码）。
 */
export async function sixhomeLogin(username: string, password: string, remember: boolean): Promise<void> {
  username = username.trim();
  if (!username) throw new Error("请填写 6home 账号。");
  if (!password) throw new Error("请填写 6home 密码。");
  const revision = ++credentialRevision;
  const body = new URLSearchParams({ username, password }).toString();
  const res = await sixhomeFetch(SIXHOME_ENDPOINTS.login, {
    method: "POST",
    headers: {
      "Content-Type": "application/x-www-form-urlencoded",
      "X-Requested-With": "XMLHttpRequest",
      Referer: absoluteUrl(SIXHOME_ENDPOINTS.createPage),
    },
    body,
    signal: AbortSignal.timeout(20_000),
    redirect: "error",
  });
  const text = res.bytes.toString("utf8");
  let payload: unknown;
  try {
    payload = JSON.parse(text);
  } catch {
    throw new Error("6home 登录返回了无法解析的内容，请稍后重试。");
  }
  parseSixhomeLogin(payload);
  if (revision !== credentialRevision) throw new Error("6home 登录已变更，请重新确认当前账号。");
  if (remember) await writeSixhomeCredentials(username, password);
  else clearSixhomeCredentials();
}

/** 当前会话状态（含是否有账号密码可用来自动续登）。 */
export async function sixhomeStatus(): Promise<SixhomeSessionStatus> {
  const hasCredentials = readSixhomeCredentials() !== null;
  const loggedIn = await sixhomeLoggedIn().catch(() => false);
  return { loggedIn, hasCredentials, method: loggedIn ? (hasCredentials ? "password" : "session") : "none" };
}

/**
 * 确保有可用会话：已有会话直接用；掉了且存了账号密码就用密码续登；否则抛人话错误提示去登录。
 * 返回实际生效的续登策略。
 */
export function ensureSixhomeSession(): Promise<SixhomeLoginMethod> {
  // Concurrent generation jobs share the same cookie check and re-login.
  if (checkingSession) return checkingSession;
  const pending = checkSixhomeSession().finally(() => {
    if (checkingSession === pending) checkingSession = undefined;
  });
  checkingSession = pending;
  return pending;
}

async function checkSixhomeSession(): Promise<SixhomeLoginMethod> {
  const revision = credentialRevision;
  const loggedIn = await sixhomeLoggedIn();
  if (revision !== credentialRevision) throw new Error("6home 登录已变更，请重新确认当前账号。");
  if (loggedIn) {
    return readSixhomeCredentials() ? "password" : "session";
  }
  const record = await decryptCredentials(readSixhomeCredentials());
  if (!record || revision !== credentialRevision) {
    throw new Error("6home 会话已失效，请重新登录 6home 账号。");
  }
  await sixhomeLogin(record.username, record.password, true);
  return "password";
}

// ── 登出 ────────────────────────────────────────────────────────────────────

/**
 * 真正登出：清凭据 + **清掉分区里的会话 cookie**。
 *
 * 为什么必须清 cookie（2026-11-01 用户实测「点退出登录没反应」）：
 * 6home 的登录态**就是**分区里那个会话 cookie（POST /loginact 发回来的）。
 * 以前「退出登录」只删了 credentials.json + 哨兵 apiKey，cookie 纹丝不动 →
 * 探活照样打得到创建页 → `status.loggedIn` 仍是 true → 卡片还是「已登录」，
 * 而且抽屉刷新时 `reconcileSession` 还会把哨兵**补回来** → 用户点完什么都没发生。
 * 更糟的是存了密码的话，下次提交 `ensureSixhomeSession` 会**自动登回来**。
 *
 * 两套连接方式（纯 HTTP / 浏览器驱动）共用同一个分区，所以清一次两边都退干净。
 */
export async function sixhomeLogout(): Promise<void> {
  clearSixhomeCredentials();
  const ses = sixhomeSession();
  try {
    const cookies = await ses.cookies.get({ url: SIXHOME_BASE_URL });
    await Promise.all(cookies.map((cookie) => ses.cookies.remove(SIXHOME_BASE_URL, cookie.name)));
  } catch {
    /* best-effort：cookie 删不掉也不该让「退出登录」失败（凭据已清） */
  }
  try {
    // 兜底：按 origin 清一遍（cookie 可能带 path  scoping，逐个删可能漏）。
    await ses.clearStorageData({ storages: ["cookies"], origin: SIXHOME_BASE_URL });
  } catch {
    /* best-effort */
  }
}

// ── 连接方式（两套实现，用户自选） ────────────────────────────────────────────

/**
 * 连接方式：
 *  - 'http'   ：全程走同源接口（登录用 POST /loginact，不开任何窗口）。快、省资源。
 *  - 'browser'：后台开隐藏窗口驱动 6home 真实网页（登录在可见窗口里做）。抗风控/抗改版。
 * 两套共用同一持久分区，登录态互通。
 */
export type SixhomeConnectionMode = "http" | "browser";

const connectionFile = (): string => path.join(sixhomeDir(), "connection.json");

export function readSixhomeConnectionMode(): SixhomeConnectionMode {
  try {
    const raw = JSON.parse(fs.readFileSync(connectionFile(), "utf8")) as { mode?: unknown };
    return raw?.mode === "browser" ? "browser" : "http";
  } catch {
    return "http";
  }
}

export function writeSixhomeConnectionMode(mode: SixhomeConnectionMode): SixhomeConnectionMode {
  const value: SixhomeConnectionMode = mode === "browser" ? "browser" : "http";
  fs.mkdirSync(sixhomeDir(), { recursive: true });
  fs.writeFileSync(connectionFile(), JSON.stringify({ mode: value }, null, 2), "utf8");
  return value;
}
