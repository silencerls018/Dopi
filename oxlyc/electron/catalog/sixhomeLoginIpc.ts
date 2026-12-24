// 6home 连接 IPC：状态 / 登录 / 登出 / 选连接方式。
//
// 登录只有一条路（账号密码 form POST），但**连接方式**两套由用户选：
//   - 'http'   ：全程走同源接口（登录用 POST /loginact，不开任何窗口）。
//   - 'browser'：后台开隐藏窗口驱动 6home 真实网页（登录在可见窗口里做）。
// 两套共用同一持久分区，登录态互通——在任一套里登录过，另一套立刻能用。
//
// 模型门控：6home 的 authType=none（cookie 会话），必须写一个**哨兵 apiKey**到
// apiKeysByVendor['sixhome']，否则未登录时模型也会出现在下拉里（见 modelCatalogCache
// 的 AUTH_NONE_REQUIRES_CONNECTION）。哨兵不是真凭据，只是「已连接」标记。
import {
  clearModelCatalogVendorApiKey,
  readCatalog,
  upsertModelCatalogVendorApiKey,
} from "./catalogStore";
import {
  readSixhomeConnectionMode,
  readSixhomeCredentials,
  sixhomeAccountRevision,
  sixhomeLogin,
  sixhomeLogout,
  sixhomeStatus,
  writeSixhomeConnectionMode,
  type SixhomeConnectionMode,
} from "./sixhomeSession";
import { SIXHOME_VENDOR_SEED } from "./sixhomeVendor";

const SENTINEL_KEY = "sixhome-session";

/** 连接状态（渲染层用它显示「未登录 / 已登录 / 已记住密码」）。 */
export async function sixhomeConnectionStatus() {
  const revision = sixhomeAccountRevision();
  const { loggedIn, hasCredentials, connectionState } = await sixhomeStatus();
  let catalogChanged = false;
  if (revision === sixhomeAccountRevision() && (loggedIn || !connectionState || connectionState === "rejected")) {
    const marker = readCatalog().apiKeysByVendor[SIXHOME_VENDOR_SEED.key];
    if (Boolean(marker?.apiKey && marker.enabled) !== loggedIn) {
      await setSentinel(loggedIn);
      catalogChanged = true;
    }
  }
  return { loggedIn, hasCredentials, connectionState, catalogChanged, mode: readSixhomeConnectionMode() };
}

/** 未选择记住密码的用户启动时不访问 6home。 */
export async function restoreSixhomeConnection(): Promise<boolean> {
  if (!readSixhomeCredentials()) return false;
  return (await sixhomeConnectionStatus()).catalogChanged;
}

/** 写/清「已连接」哨兵，让 6home 的模型在下拉里出现/消失。 */
let markerWrite: Promise<unknown> | undefined;
async function setSentinel(connected: boolean): Promise<void> {
  if (!connected) {
    markerWrite = undefined;
    clearModelCatalogVendorApiKey(SIXHOME_VENDOR_SEED.key);
    return;
  }
  if (markerWrite) {
    await markerWrite;
    return;
  }
  const job = upsertModelCatalogVendorApiKey(SIXHOME_VENDOR_SEED.key, { apiKey: SENTINEL_KEY, enabled: true });
  markerWrite = job;
  try {
    await job;
  } finally {
    if (markerWrite === job) markerWrite = undefined;
  }
}

/**
 * 登录。
 * @param remember true = 记住账号密码（safeStorage 加密存本机，掉线自动续登）；
 *                 false = 仅保留本次会话（不落盘密码，掉线需重新登录）。
 */
export async function sixhomeLoginRequest(input: {
  username: string;
  password: string;
  remember?: boolean;
}): Promise<{ ok: boolean; loggedIn: boolean; hasCredentials: boolean; mode: SixhomeConnectionMode }> {
  const remember = input.remember !== false;
  await sixhomeLogin(String(input.username || ""), String(input.password || ""), remember);
  await setSentinel(true);
  return { ok: true, loggedIn: true, hasCredentials: Boolean(readSixhomeCredentials()), mode: readSixhomeConnectionMode() };
}

/**
 * 登出：清凭据 + **清会话 cookie** + 清哨兵。
 *
 * cookie 必须一起清（见 sixhomeSession.sixhomeLogout 的注释）：6home 的登录态就是那个
 * 会话 cookie，不清的话状态仍是「已登录」，用户点完像什么都没发生。
 */
export async function sixhomeLogoutRequest(): Promise<{ ok: boolean; loggedIn: boolean }> {
  await sixhomeLogout();
  await setSentinel(false);
  return { ok: true, loggedIn: false };
}

/** 选连接方式（纯 HTTP / 浏览器）。 */
export async function sixhomeSetConnectionModeRequest(mode: unknown): Promise<{
  ok: boolean;
  mode: SixhomeConnectionMode;
}> {
  const value = writeSixhomeConnectionMode(mode === "browser" ? "browser" : "http");
  return { ok: true, mode: value };
}

export async function sixhomeSyncModelsRequest() {
  const { syncSixhomeModels } = await import("./sixhomeModelSync");
  const result = await syncSixhomeModels();
  if (!readCatalog().apiKeysByVendor[SIXHOME_VENDOR_SEED.key]?.enabled) await setSentinel(true);
  return result;
}
