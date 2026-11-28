import { spawn, spawnSync } from "node:child_process";
import { createRequire } from "node:module";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { installChildProcessLifecycle } from "./child-process-lifecycle.mjs";

const require = createRequire(import.meta.url);
const electron = require("electron");
const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");

// Auto-load the onboarding agent LLM (dm-fox gpt-5.5) from .secrets/agent.key so
// model onboarding works without manual `export`s. Already-set env vars win.
function loadOnboardingAgentEnv() {
  const out = {};
  let key = process.env.OXLYC_ONBOARDING_AGENT_KEY || "";
  const keyPath = path.join(repoRoot, ".secrets", "agent.key");
  if (!key && fs.existsSync(keyPath)) {
    try { key = fs.readFileSync(keyPath, "utf8").trim(); } catch { /* ignore */ }
  }
  if (!key) return out;
  out.OXLYC_ONBOARDING_AGENT_KEY = key;
  out.OXLYC_ONBOARDING_AGENT_BASE_URL = process.env.OXLYC_ONBOARDING_AGENT_BASE_URL || "https://dm-fox.rjj.cc/codex/v1";
  out.OXLYC_ONBOARDING_AGENT_MODEL = process.env.OXLYC_ONBOARDING_AGENT_MODEL || "gpt-5.5";
  out.OXLYC_ONBOARDING_AGENT_PROVIDER = process.env.OXLYC_ONBOARDING_AGENT_PROVIDER || "openai-compatible";
  return out;
}

const env = {
  ...process.env,
  ...loadOnboardingAgentEnv(),
  OXLYC_LAUNCHER_PID: String(process.pid),
};
delete env.ELECTRON_RUN_AS_NODE;

// Windows 下把控制台切到 UTF-8（chcp 65001），与 dev-electron 保持一致，
// 避免中文路径/用户名下 Electron 子进程输出乱码。可用 OXLYC_SKIP_UTF8_CONSOLE=1 关闭。
function configureWindowsConsoleEncoding() {
  if (process.platform !== "win32" || process.env.OXLYC_SKIP_UTF8_CONSOLE === "1") return;
  const command = process.env.ComSpec || "cmd.exe";
  spawnSync(command, ["/d", "/s", "/c", "chcp 65001 >nul"], {
    stdio: "ignore",
    env: process.env,
  });
}

configureWindowsConsoleEncoding();

function readHardwareAccelerationEnabled() {
  const configuredRoot = process.env.OXLYC_SETTINGS_DIR || process.env.OXLYC_ELECTRON_USER_DATA_DIR;
  const defaultRoot = process.platform === "win32"
    ? path.join(process.env.APPDATA || path.join(os.homedir(), "AppData", "Roaming"), "oxlyc")
    : process.platform === "darwin"
      ? path.join(os.homedir(), "Library", "Application Support", "oxlyc")
      : path.join(process.env.XDG_CONFIG_HOME || path.join(os.homedir(), ".config"), "oxlyc");
  try {
    const value = JSON.parse(fs.readFileSync(path.join(configuredRoot || defaultRoot, "graphics.json"), "utf8"));
    if (typeof value?.hardwareAccelerationEnabled === "boolean") return value.hardwareAccelerationEnabled;
    if (typeof value?.preferDiscreteGpu === "boolean") return value.preferDiscreteGpu;
  } catch { /* no saved setting: default to GPU acceleration */ }
  return true;
}

// ---------------------------------------------------------------------
// GPU 兼容性自适应兜底
// 目标：换到“无 GPU 的电脑”（虚拟机 / 远程桌面 / 云桌面 / 核显受限等）
//       也能直接启动，不会因 GPU 硬件加速崩溃白屏。
//  - 检测到无可用 GPU / 虚拟化 / 远程会话时，自动追加：
//        --disable-gpu --no-sandbox --disable-software-rasterizer
//  - 允许用户显式控制：
//        OXLYC_DISABLE_GPU=1  强制禁用 GPU（最稳妥）
//        OXLYC_FORCE_GPU=1    强制不添加降级参数（有 GPU 且想用硬件加速）
//        OXLYC_FORCE_HIGH_PERFORMANCE_GPU=1  优先独立显卡（多 GPU 设备上的画布合成卡顿兜底）
//        OXLYC_DISABLE_SANDBOX=0  即使降级也不加 --no-sandbox
//  - 已是命令行显式传入的参数优先，这里只做“没有就补”的兜底。
// ---------------------------------------------------------------------
function looksLikeHeadlessGpu() {
  // 1) 用户显式控制
  if (process.env.OXLYC_DISABLE_GPU === "1") return true;
  if (process.env.OXLYC_FORCE_GPU === "1") return false;

  // 2) 已知的虚拟化 / 远程会话环境变量
  const lowerEnv = Object.fromEntries(
    Object.entries(process.env).map(([k, v]) => [k.toLowerCase(), v]),
  );
  if (lowerEnv["sessionname"] && /^rdp-?tcp/i.test(String(lowerEnv["sessionname"]))) {
    return true; // 远程桌面会话
  }
  if (
    lowerEnv["remote_session"] === "1" ||
    (lowerEnv["rds_sessionname"] && /^rdp/i.test(String(lowerEnv["rds_sessionname"])))
  ) {
    return true;
  }
  if (lowerEnv["virtual_machine"] === "1") return true;

  // 3) 常见虚拟化厂商品牌串（含 hypervisor 进程名）
  const brand = `${os.hostname()} ${String(process.env.PROCESSOR_IDENTIFIER || "")}`.toLowerCase();
  if (/vmware|virtualbox|qemu|kvm|hyper-v|microsoft virtual|parallels|xen/i.test(brand)) {
    return true;
  }

  // 4) Windows：用 wmic 查显卡，命中纯软渲染/无独立显卡即视为需兜底
  if (process.platform === "win32") {
    try {
      const { status, stdout } = spawnSync(
        "wmic",
        ["path", "win32_VideoController", "get", "name"],
        { encoding: "utf8", windowsHide: true, timeout: 8000 },
      );
      if (status === 0 && stdout) {
        const names = stdout
          .split(/\r?\n/)
          .map((s) => s.trim())
          .filter((s) => s && !/^name$/i.test(s));
        if (names.length === 0) return true; // 查不到任何显卡 -> 无可用 GPU
        const combined = names.join(" ").toLowerCase();
        if (
          /microsoft basic display|microsoft hyper-v|virtualbox|vmware svga|qxl|basic render/i.test(
            combined,
          )
        ) {
          return true;
        }
      }
    } catch { /* 忽略查询失败，交给参数显式控制兜底 */ }
  }

  // 5) macOS/Linux 无轻量检测时，默认不降级（保留硬件加速）
  return false;
}

function buildElectronArgs() {
  const explicit = process.argv.length > 2 ? process.argv.slice(2) : ["."];
  const hasExplicitGpu = explicit.some((a) => a.startsWith("--disable-gpu"));
  const hasExplicitSandbox = explicit.some((a) => a.startsWith("--no-sandbox"));

  // These must be present at Electron process creation, matching the user's
  // successful GPU-off diagnostic launch. The main process also applies this
  // preference for packaged launches that bypass this script.
  if (!readHardwareAccelerationEnabled()) {
    const argsWithoutGpuPreference = explicit.filter((a) =>
      !a.startsWith("--force_high_performance_gpu") && !a.startsWith("--force_low_power_gpu"));
    return [...argsWithoutGpuPreference,
      ...(!hasExplicitGpu ? ["--disable-gpu"] : []),
      ...(!explicit.includes("--disable-software-rasterizer") ? ["--disable-software-rasterizer"] : [])];
  }

  if (!looksLikeHeadlessGpu()) {
    const hasExplicitGpuPreference = explicit.some((a) =>
      a.startsWith("--force_high_performance_gpu") || a.startsWith("--force_low_power_gpu"),
    );
    return process.env.OXLYC_FORCE_HIGH_PERFORMANCE_GPU === "1" && !hasExplicitGpu && !hasExplicitGpuPreference
      ? [...explicit, "--force_high_performance_gpu"]
      : explicit;
  }

  const extra = ["--disable-gpu", "--disable-software-rasterizer"];
  if (process.env.OXLYC_DISABLE_SANDBOX !== "0") extra.push("--no-sandbox");
  const additions = extra.filter((flag) => {
    if (flag === "--disable-gpu" && hasExplicitGpu) return false;
    if (flag === "--no-sandbox" && hasExplicitSandbox) return false;
    return true;
  });
  return [...explicit, ...additions];
}

const args = buildElectronArgs();

const childProcessLifecycle = installChildProcessLifecycle();
const child = childProcessLifecycle.track(spawn(electron, args, {
  stdio: "inherit",
  shell: false,
  env,
}));

child.on("exit", (code, signal) => {
  if (childProcessLifecycle.isShuttingDown()) return;
  childProcessLifecycle.shutdown("SIGTERM", code ?? (signal ? 1 : 0));
});
