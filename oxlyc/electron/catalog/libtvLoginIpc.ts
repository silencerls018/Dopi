// LibTV（Live TV 无线画布）登录/登出/状态 IPC 处理器（主进程侧）。
// 与 dreamina 的设备码 OAuth 不同：libtv 是「浏览器回调式」登录——
//   · 登录：`libtv login web --open` 起本地回调服务器 + 自动开浏览器，用户在网页完成授权后
//     写 `~/.libtv/credentials.json`，命令退出。无需设备码轮询循环，但命令退出时机各版本不一，
//     故 loginStart 发起后**轮询 `account info`** 直到检测到登录态（最多 ~60s）兜底两种行为。
//   · 状态：`libtv account info` 输出 JSON（含 user / activeAccount / teamId）→ 有 user 即已登录。
//   · 登出：`libtv logout` + 兜底删除 credentials.json（本地 CLI 登录态的唯一真相）。
//
// 登录态不直接进 oxlyc 模型门控——renderer 侧（LibtvCard + OnboardingDrawer）在检测到已登录时
// 往 apiKeysByVendor["libtv-live"] 写一个**哨兵** apiKey，复用既有 hasApiKey 门控：
// 未登录（无哨兵）→ 模型不显示；登录（有哨兵）→ 模型出现。
import { existsSync, rmSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { resolveLibtvBin, runLibtvCli } from "./libtvCli";
import { desktopT } from "../i18n";
import { installLibtvFromOfficialSkill } from "./libtvInstaller";
import { compareVersions, getLibtvRelease, LIBTV_MIN_VERSION, parseLibtvVersion } from "./libtvRelease";

export type LibtvStatus = {
  /** libtv 二进制是否可解析到（installed=false 时连状态都查不了）。 */
  installed: boolean;
  /** 是否检测到有效登录态（account info 含 user）。 */
  loggedIn: boolean;
  /** 已登录账号名（用于卡片展示，无则空串）。 */
  account: string;
  version: string;
  needsUpdate: boolean;
  updateAvailable?: boolean;
  latestVersion?: string;
  connectionState?: 'authenticated' | 'unauthenticated' | 'unavailable';
};

/** 睡眠（轮询节流用）。 */
function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

/** 解析 `account info` 输出：抠 JSON，user / activeAccount 任意存在即视为已登录。 */
function parseAccountStatus(stdout: string, stderr: string): { loggedIn: boolean; account: string } {
  const text = `${stdout}\n${stderr}`;
  const start = text.indexOf("{");
  const end = text.lastIndexOf("}");
  if (start >= 0 && end > start) {
    try {
      const parsed = JSON.parse(text.slice(start, end + 1)) as Record<string, unknown>;
      const user =
        (parsed.user as Record<string, unknown> | undefined) ||
        (parsed.account as Record<string, unknown> | undefined) ||
        (parsed.activeAccount as Record<string, unknown> | undefined);
      const name = typeof user === "object" && user ? String(user.name ?? user.nickname ?? user.username ?? user.accountName ?? user.uuid ?? user.id ?? user.accountId ?? "") : String(user ?? "");
      const teamId = String(parsed.teamId ?? "");
      if (name || teamId || parsed.loggedIn === true) return { loggedIn: true, account: name || teamId };
      return { loggedIn: false, account: "" };
    } catch {
      /* 非纯 JSON，退回文本特征判定 */
    }
  }
  // 文本兜底：出现「未登录 / not logged / login required」明确未登录；出现 user/team 字样视为已登录。
  if (/未登录|not\s*logged\s*in|login\s*required|unauthorized/i.test(text)) return { loggedIn: false, account: "" };
  if (/activeAccount|"user"|teamId/i.test(text)) return { loggedIn: true, account: "" };
  return { loggedIn: false, account: "" };
}

/** 检测安装 + 登录态。account info 会查询远端账户，但不发起生成。 */
export async function libtvStatus(): Promise<LibtvStatus> {
  const bin = resolveLibtvBin();
  const versionResult = await runLibtvCli(["--version"], { timeoutMs: 10_000, bin }).catch(() => null);
  const version = versionResult ? parseLibtvVersion(`${versionResult.stdout}\n${versionResult.stderr}`) : "";
  if (!versionResult || versionResult.code !== 0 || !version) {
    return { installed: false, loggedIn: false, account: "", version: "", needsUpdate: false };
  }
  // A release-channel outage must not disable an already supported CLI.
  const latestVersion = await getLibtvRelease().then(release => release.version).catch(() => '');
  const needsUpdate = compareVersions(version, LIBTV_MIN_VERSION) < 0;
  const base = { installed: true, version, needsUpdate, latestVersion, updateAvailable: Boolean(latestVersion && compareVersions(version, latestVersion) < 0) };
  if (needsUpdate) return { ...base, loggedIn: false, account: '' };
  const ran = await runLibtvCli(["account", "info"], { timeoutMs: 20_000, bin }).catch(() => null);
  if (!ran || ran.code !== 0) return { ...base, loggedIn: false, account: '', connectionState: ran && /\b401\b|未登录|unauthorized|not logged in/i.test(`${ran.stdout}\n${ran.stderr}`) ? 'unauthenticated' : 'unavailable' };
  const status = parseAccountStatus(ran.stdout, ran.stderr);
  return { ...base, ...status, connectionState: status.loggedIn ? 'authenticated' : 'unauthenticated' };
}

/** 发起浏览器登录：开页授权，轮询 account info 直到检测到登录态（最多 ~60s）。 */
export async function libtvLoginStart(): Promise<{ ok: boolean; message: string }> {
  const bin = resolveLibtvBin();
  const initialStatus = await libtvStatus();
  if (!initialStatus.installed) return { ok: false, message: desktopT("libtv.notInstalled") };
  if (initialStatus.needsUpdate) {
    return { ok: false, message: desktopT("libtv.updateRequired", { version: initialStatus.version, required: LIBTV_MIN_VERSION }) };
  }
  if (initialStatus.loggedIn) return { ok: true, message: desktopT('libtv.loginSuccess') };
  // 发起登录（不 await：命令可能在登录完成后才退出，也可能后台写 credentials 后立刻退出）。
  void runLibtvCli(["login", "web", "--open"], { timeoutMs: 600_000, bin }).catch(() => null);
  for (let i = 0; i < 30; i += 1) {
    await sleep(2000);
    const s = await libtvStatus();
    if (s.loggedIn) return { ok: true, message: desktopT("libtv.loginSuccess") };
  }
  return { ok: false, message: desktopT("libtv.loginTimeout") };
}

/** 从官方发布通道安装 CLI；UI 随后继续调用 loginStart 完成浏览器授权。 */
export async function libtvInstall(): Promise<{ ok: boolean; message: string }> {
  return installLibtvFromOfficialSkill();
}

/** 退出登录：优先走 `libtv logout`，兜底删除 credentials.json（本地 CLI 登录态唯一真相）。 */
export async function libtvLogout(): Promise<{ ok: boolean }> {
  const bin = resolveLibtvBin();
  if (bin && existsSync(bin)) {
    await runLibtvCli(["logout"], { timeoutMs: 15_000, bin }).catch(() => null);
  }
  const credPath = path.join(os.homedir(), ".libtv", "credentials.json");
  if (existsSync(credPath)) {
    try {
      rmSync(credPath, { force: true });
    } catch {
      /* 非致命：logout 命令已尽力 */
    }
  }
  return { ok: true };
}

