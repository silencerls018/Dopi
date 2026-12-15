import { spawn } from "node:child_process";
import { existsSync, mkdirSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { session } from "electron";
import { applyNativeAccountProxyEnv } from "../ai/nativeAccountNetwork";
import { readProxyPrefs } from "../proxySettings";
import { resolveProxy } from "../systemProxy";
import { enterLibtvCommand } from './libtvUpdateGuard';

/** Resolve the CLI independently of canvas binding and model operations. */
export function resolveLibtvBin(): string {
  const override = (process.env.LIBTV_BIN || "").trim();
  if (override && existsSync(override)) return path.resolve(override);
  const exe = process.platform === "win32" ? "libtv.exe" : "libtv";
  const candidate = path.join(os.homedir(), ".libtv", exe);
  if (existsSync(candidate)) return candidate;
  return exe;
}

export type LibtvFinished = { code: number; stdout: string; stderr: string };

async function libtvChildEnv(): Promise<NodeJS.ProcessEnv> {
  const proxy = await resolveProxy(session.defaultSession, readProxyPrefs(), "https://api2.liblib.art");
  const proxyUrl = proxy.kind === "http" ? proxy.url : "";
  const env = applyNativeAccountProxyEnv(process.env, proxyUrl);
  env.NODE_USE_SYSTEM_CA = "1";
  // The CLI has its own Node runtime, so Electron's dispatcher does not apply.
  if (proxyUrl) env.NODE_USE_ENV_PROXY = "1";
  return env;
}

export async function runLibtvCli(args: string[], opts: { timeoutMs?: number; bin: string; signal?: AbortSignal }): Promise<LibtvFinished> {
  const leave = await enterLibtvCommand();
  try {
    const env = await libtvChildEnv();
    return await new Promise<LibtvFinished>((resolve) => {
      // Explicit -p routing must not inherit a workspace/group binding from the app's launch directory.
      const cwd = path.join(os.homedir(), '.libtv', 'oxlyc-cli');
      try { mkdirSync(cwd, { recursive: true }); }
      catch (error) { resolve({ code: -1, stdout: '', stderr: String(error) }); return; }
      const child = spawn(opts.bin, args, { cwd, windowsHide: true, env });
      let stdout = "";
      let stderr = "";
      const timer = opts.timeoutMs === 0 ? undefined : setTimeout(() => {
        try { child.kill("SIGKILL"); } catch { /* ignore */ }
      }, opts.timeoutMs ?? 600_000);
      const abort = () => { try { child.kill("SIGKILL"); } catch { /* ignore */ } };
      if (opts.signal?.aborted) abort();
      else opts.signal?.addEventListener("abort", abort, { once: true });
      child.stdout?.on("data", (chunk) => { stdout += String(chunk); });
      child.stderr?.on("data", (chunk) => { stderr += String(chunk); });
      child.on("error", (error) => { stderr += String(error); });
      child.on("close", (code) => {
        clearTimeout(timer);
        opts.signal?.removeEventListener("abort", abort);
        resolve({ code: code ?? -1, stdout, stderr });
      });
    });
  } finally { leave(); }
}
