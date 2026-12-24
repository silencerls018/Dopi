import { createHash } from "node:crypto";
import { ensureElevenCli, elevenCliInstalled } from "./elevenCliInstall";
import { ElevenCliUnauthorized, runElevenCli } from "./elevenCliProcess";

export { ELEVEN_CLI_VERSION, ensureElevenCli, elevenCliInstalled } from "./elevenCliInstall";
export { runElevenCli, type ElevenCliRunOptions } from "./elevenCliProcess";

type LoginAttempt = { controller: AbortController; result: Promise<void> };
let login: LoginAttempt | undefined;

async function authorize(signal: AbortSignal) {
  // Installation can finish and remain reusable after cancellation. Never
  // launch the browser for a cancelled attempt, even on a slow download.
  await new Promise<void>((resolve, reject) => {
    const cancel = () => reject(new Error("已取消 ElevenLabs 登录。"));
    signal.addEventListener("abort", cancel, { once: true });
    void ensureElevenCli()
      .then(resolve, reject)
      .finally(() => signal.removeEventListener("abort", cancel));
  });
  await runElevenCli(["auth", "login"], { signal, timeoutMs: 180000, maxBytes: 256 * 1024 });
}

export function elevenCliLogin(): Promise<void> {
  if (login) return login.result;
  const controller = new AbortController();
  const result = authorize(controller.signal).finally(() => {
    if (login?.controller === controller) login = undefined;
  });
  login = { controller, result };
  return result;
}

export function elevenCliCancelLogin(): void {
  login?.controller.abort();
}

function parse(data: Buffer): Record<string, unknown> {
  try {
    const result = JSON.parse(data.toString("utf8"));
    if (result && typeof result === "object" && !Array.isArray(result)) return result;
  } catch {
    /* Do not include the potentially private response in an exception. */
  }
  throw new Error("无法识别 ElevenLabs 账号状态，请重新登录。");
}

function accountLabel(email: unknown, id: string): string {
  const match = typeof email === "string" && email.match(/^([^@\s])[^@\s]*@([a-z0-9.-]{1,100})$/i);
  return match ? match[1] + "***@" + match[2] : "ElevenLabs · " + id.slice(0, 8);
}

export async function elevenCliIdentity(): Promise<{ id: string; label: string } | null> {
  if (!elevenCliInstalled()) return null;
  const options = { timeoutMs: 15000, maxBytes: 256 * 1024 };
  const status = parse(await runElevenCli(["auth", "status", "--json"], options));
  const oauth = Array.isArray(status.schemes) && status.schemes.find((item) => item?.scheme === "OAuth");
  if (typeof oauth?.logged_in !== "boolean") throw new Error("无法确认 ElevenLabs 官方登录状态。");
  if (!oauth.logged_in) return null;
  // Only the browser session in the official CLI's unprofiled keyring is
  // supported. Do not accept an environment credential or a shadowed login.
  const active = Array.isArray(oauth.sources)
    ? oauth.sources.filter((item: { state?: string }) => item?.state === "active")
    : [];
  if (oauth.login_flow !== "pkce" || active.length !== 1 || active[0]?.source !== "keyring entry elevenlabs:OAuth")
    throw new Error("无法确认 ElevenLabs 浏览器授权来源，请重新登录。");
  try {
    const user = parse(
      await runElevenCli(
        [
          "user",
          "get",
          "--no-retry",
          "--no-extract",
          "--format",
          "json",
          "--query",
          "{user_id: user_id, workspace_id: workspace_id, email: email}",
        ],
        options,
      ),
    );
    // GET /v1/user requires both fields, including on free accounts.
    if (
      typeof user.user_id !== "string" ||
      !user.user_id.trim() ||
      typeof user.workspace_id !== "string" ||
      !user.workspace_id.trim()
    )
      throw new Error("无法确认 ElevenLabs 账号和工作区，请检查账号读取权限。");
    // A user may work in multiple isolated workspaces. Never key caches by
    // display name, email or an OAuth token that changes when refreshed.
    const id = createHash("sha256")
      .update(JSON.stringify([user.user_id, user.workspace_id]))
      .digest("hex");
    return { id, label: accountLabel(user.email, id) };
  } catch (error) {
    if (error instanceof ElevenCliUnauthorized) return null;
    throw error;
  }
}
