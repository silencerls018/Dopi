import { spawn } from "node:child_process";
import fs from "node:fs/promises";
import path from "node:path";
import { verifiedElevenCliBinary } from "./elevenCliInstall";

export type ElevenCliRunOptions = {
  stdin?: string;
  timeoutMs?: number;
  maxBytes?: number;
  signal?: AbortSignal;
  /** --format http emits the complete upstream response even on API errors. */
  httpResponse?: boolean;
};

// Supplying a key, even from an inherited shell, could charge the wrong
// workspace. Only keep OS keyring, browser and network discovery variables.
export function elevenCliEnv(source: NodeJS.ProcessEnv = process.env): NodeJS.ProcessEnv {
  const env: NodeJS.ProcessEnv = {};
  for (const key of [
    "SystemRoot",
    "WINDIR",
    "COMSPEC",
    "USERPROFILE",
    "APPDATA",
    "LOCALAPPDATA",
    "HOME",
    "USER",
    "USERNAME",
    "LANG",
    "LC_ALL",
    "TMP",
    "TEMP",
    "TMPDIR",
    "XDG_RUNTIME_DIR",
    "XDG_CONFIG_HOME",
    "XDG_CURRENT_DESKTOP",
    "DISPLAY",
    "WAYLAND_DISPLAY",
    "DBUS_SESSION_BUS_ADDRESS",
    "XAUTHORITY",
    "HTTP_PROXY",
    "HTTPS_PROXY",
    "NO_PROXY",
    "http_proxy",
    "https_proxy",
    "no_proxy",
  ]) {
    if (source[key]) env[key] = source[key];
  }
  if (process.platform === "win32") {
    const root = source.SystemRoot || source.WINDIR;
    if (root) env.PATH = [path.join(root, "System32"), root].join(path.delimiter);
  } else {
    env.PATH = "/usr/bin:/bin:/usr/sbin:/sbin:/usr/local/bin";
  }
  env.ELEVENLABS_BASE_URL = "https://api.elevenlabs.io";
  env.ELEVENLABS_RETRIES = "0";
  env.ELEVENLABS_TELEMETRY = "off";
  env.DO_NOT_TRACK = "1";
  return env;
}

export class ElevenCliUnauthorized extends Error {
  constructor() {
    super("ElevenLabs 登录已失效，请重新登录。");
  }
}

function cliFailure(data: Buffer, login: boolean) {
  // Never forward raw stdout, stderr, process errors, URLs or arguments.
  if (login) return new Error("ElevenLabs 登录失败。请检查浏览器授权和网络连接后重试。");
  try {
    const error = data.length <= 64 * 1024 && JSON.parse(data.toString("utf8"))?.error;
    if (error?.code === 401) return new ElevenCliUnauthorized();
    if (error?.code === 403) return new Error("当前账号没有此操作权限，请检查 ElevenLabs 授权。");
    if (error?.reason === "validationError") return new Error("ElevenLabs 组件未通过参数校验，请检查输入。");
  } catch {
    /* Invalid or partial output is not a verified HTTP response. */
  }
  return new Error("ElevenLabs 请求未确认，请检查网络和登录状态。如已提交生成任务，请先核对记录，避免重复计费。");
}

function cancelled(login: boolean) {
  return new Error(login ? "已取消 ElevenLabs 登录。" : "已取消 ElevenLabs 请求。若已提交，请核对任务记录后再操作。");
}

async function execute(file: string, cwd: string, args: string[], options: ElevenCliRunOptions) {
  const login = args[0] === "auth" && args[1] === "login";
  const signal = options.signal;
  const limit = options.maxBytes ?? 16 * 1024 * 1024;
  return new Promise<Buffer>((resolve, reject) => {
    if (signal?.aborted) return reject(cancelled(login));
    const launch = () => spawn(file, args, { cwd, env: elevenCliEnv(), windowsHide: true, shell: false });
    let child: ReturnType<typeof launch>;
    const unavailable = () => new Error("无法启动 ElevenLabs 登录组件，请检查系统兼容性和程序权限。");
    try {
      child = launch();
    } catch {
      return reject(unavailable());
    }
    let stopped: Error | undefined;
    let size = 0;
    const chunks: Buffer[] = [];
    const stop = (error: Error) => {
      if (stopped) return;
      stopped = error;
      child.kill();
    };
    const abort = () => stop(cancelled(login));
    const timer = setTimeout(
      () =>
        stop(
          new Error(
            login
              ? "ElevenLabs 登录超时，请再次登录并在浏览器中完成授权。"
              : "ElevenLabs 请求超时，请先核对任务记录，避免重复计费。",
          ),
        ),
      options.timeoutMs ?? 60000,
    );
    signal?.addEventListener("abort", abort, { once: true });
    const cleanup = () => {
      clearTimeout(timer);
      signal?.removeEventListener("abort", abort);
    };
    child.once("error", () => {
      cleanup();
      reject(stopped ?? unavailable());
    });
    child.stdout.on("data", (chunk: Buffer) => {
      if (stopped) return;
      size += chunk.length;
      if (size > limit) return stop(new Error("ElevenLabs 返回内容过大，请先检查任务记录。"));
      chunks.push(chunk);
    });
    child.stdout.on("error", () => stop(new Error("无法读取 ElevenLabs 返回结果。")));
    child.stderr.on("error", () => stop(new Error("ElevenLabs 组件通信中断。")));
    // OAuth authorization links and service errors may contain sensitive data.
    child.stderr.resume();
    child.stdin.on("error", () => {
      /* CLI may reject input before reading stdin. */
    });
    child.stdin.end(options.stdin);
    child.once("close", (code) => {
      cleanup();
      if (stopped) return reject(stopped);
      const data = Buffer.concat(chunks, size);
      const httpError =
        code === 1 && options.httpResponse && /^HTTP\/\S+ [45]\d\d\b/.test(data.toString("ascii", 0, 32));
      if (code !== 0 && !httpError) return reject(cliFailure(data, login));
      resolve(data);
    });
  });
}

/** Private main-process primitive. Never expose argv to renderers or agents. */
export async function runElevenCli(args: string[], options: ElevenCliRunOptions = {}): Promise<Buffer> {
  if (
    args.some((arg) =>
      /^--(?:base-url|api-key|xi-api-key|wif-config|profile|debug|insecure|proxy|telemetry|retries|ca-bundle)(?:=|$)/i.test(
        arg,
      ),
    )
  )
    throw new Error("不允许覆盖 ElevenLabs 官方连接设置。");
  if (options.signal?.aborted) throw cancelled(args[0] === "auth");
  const file = await verifiedElevenCliBinary();
  const cwd = await fs.mkdtemp(path.join(path.dirname(file), ".run-")).catch(() => {
    throw new Error("无法创建 ElevenLabs 临时工作目录。");
  });
  try {
    // dotenvy searches all ancestor directories. An empty local .env stops it
    // from discovering another project's API key or account configuration.
    await fs.writeFile(path.join(cwd, ".env"), "", { flag: "wx", mode: 0o600 }).catch(() => {
      throw new Error("无法准备 ElevenLabs 独立工作目录。");
    });
    return await execute(file, cwd, args, options);
  } finally {
    await fs.rm(cwd, { recursive: true, force: true }).catch(() => undefined);
  }
}
