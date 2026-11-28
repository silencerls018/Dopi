import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { spawn } from "node:child_process";
import os from "node:os";
import path from "node:path";
import { hardenedFetch } from "../hardenedFetch";
import { desktopT } from "../i18n";
import { compareVersions, getLibtvRelease, parseLibtvVersion } from "./libtvRelease";
import { verifyLibtvCandidate } from './libtvCapabilities';
import { promoteLibtvCandidate } from './libtvInstallTransaction';
import { withLibtvUpdateLock } from './libtvUpdateGuard';

type ProcessResult = { code: number; stdout: string; stderr: string };

function run(command: string, args: string[], env: NodeJS.ProcessEnv = process.env, cwd?: string, timeoutMs = 180_000): Promise<ProcessResult> {
  return new Promise((resolve) => {
    const child = spawn(command, args, { windowsHide: true, env, cwd });
    let stdout = "";
    let stderr = "";
    const timer = setTimeout(() => {
      try { child.kill("SIGKILL"); } catch { /* ignore */ }
    }, timeoutMs);
    child.stdout?.on("data", (chunk) => { stdout += String(chunk); });
    child.stderr?.on("data", (chunk) => { stderr += String(chunk); });
    child.on("error", (error) => { stderr += String(error); });
    child.on("close", (code) => {
      clearTimeout(timer);
      resolve({ code: code ?? -1, stdout, stderr });
    });
  });
}

function compactError(result: ProcessResult): string {
  return (result.stderr || result.stdout || `exit ${result.code}`).trim().slice(0, 800);
}

let pendingInstall: Promise<{ ok: boolean; message: string }> | undefined;

/** Coalesce double clicks. The official installer only writes to an isolated candidate directory. */
export function installLibtvFromOfficialSkill(expectedVersion?: string): Promise<{ ok: boolean; message: string }> {
  if (!pendingInstall) pendingInstall = install(expectedVersion).finally(() => { pendingInstall = undefined; });
  return pendingInstall;
}

async function install(expectedVersion?: string): Promise<{ ok: boolean; message: string }> {
  const tempRoot = mkdtempSync(path.join(os.tmpdir(), "oxlyc-libtv-install-"));
  const zipPath = path.join(tempRoot, "libtv-cli-skill.zip");
  const extractScriptPath = path.join(tempRoot, "extract-libtv-skill.ps1");
  // A fresh directory avoids retaining files removed from a newer official package.
  const skillRoot = path.join(tempRoot, "skill");
  const candidateDir = path.join(tempRoot, 'candidate');
  const exe = process.platform === 'win32' ? 'libtv.exe' : 'libtv';
  const candidate = path.join(candidateDir, exe);
  const target = process.env.LIBTV_BIN?.trim() ? path.resolve(process.env.LIBTV_BIN.trim()) : path.join(os.homedir(), '.libtv', exe);
  let phase = 'release';
  const record = (state: string, message = '') => { try { mkdirSync(path.dirname(target), { recursive: true }); writeFileSync(path.join(path.dirname(target), 'oxlyc-last-update.json'), JSON.stringify({ state, phase, message, at: new Date().toISOString() }, null, 2)); } catch { /* Diagnostic failure must not break rollback. */ } };
  record('running');
  try {
    const release = await getLibtvRelease(true);
    if (expectedVersion && release.version !== expectedVersion) throw new Error(`官方通道已变为 ${release.version}，未执行指定的 ${expectedVersion} 升级。`);
    phase = 'download';
    const fetched = await hardenedFetch(release.skillUrl, {
      timeoutMs: 90_000,
      maxBytes: 50 * 1024 * 1024,
      allowRedirect: false,
      allowContentTypes: ["application/zip", "application/x-zip-compressed", "application/octet-stream"],
    });
    writeFileSync(zipPath, fetched.bytes);
    mkdirSync(skillRoot, { recursive: true });
    phase = 'extract';

    const extracted = process.platform === "win32"
      ? await (async () => {
          // powershell.exe -Command 会把尾随参数再次按 PowerShell 语法解析，含空格或非 ASCII
          // 的临时路径可能无法稳定进入 $args。改用 -File + 命名参数，确保 LiteralPath 不会变成 Null。
          writeFileSync(
            extractScriptPath,
            "param([Parameter(Mandatory=$true)][string]$ZipPath, [Parameter(Mandatory=$true)][string]$DestinationPath)\r\n" +
              "$ErrorActionPreference = 'Stop'\r\nExpand-Archive -LiteralPath $ZipPath -DestinationPath $DestinationPath -Force\r\n",
            "utf8",
          );
          return run("powershell.exe", [
            "-NoProfile", "-NonInteractive", "-ExecutionPolicy", "Bypass", "-File", extractScriptPath,
            "-ZipPath", zipPath, "-DestinationPath", skillRoot,
          ]);
        })()
      : await run("unzip", ["-o", "-q", zipPath, "-d", skillRoot]);
    if (extracted.code !== 0) throw new Error(desktopT("libtv.installExtractFailed", { message: compactError(extracted) }));

    const skillDoc = path.join(skillRoot, "SKILL.md");
    const installDoc = path.join(skillRoot, "scripts", "install.md");
    const installer = path.join(skillRoot, "scripts", process.platform === "win32" ? "install-libtv-cli.ps1" : "install-libtv-cli.sh");
    if (![skillDoc, installDoc, installer].every(existsSync)) {
      throw new Error(desktopT("libtv.installPackageIncomplete"));
    }
    // Check the machine-facing staging contract, not text in human documentation.
    const script = readFileSync(installer, 'utf8');
    if (!script.includes('LIBTV_CLI_INSTALL_DIR') || !script.includes('LIBTV_CLI_SKIP_PROFILE')) {
      throw new Error('官方安装器不支持隔离安装，已保留当前组件。');
    }
    phase = 'stage';
    const env = { ...process.env, LIBTV_CLI_VERSION: release.version, LIBTV_CLI_INSTALL_DIR: candidateDir, LIBTV_CLI_SKIP_PROFILE: '1', LIBTV_CLI_BINARY: '', NODE_USE_SYSTEM_CA: '1', LIBTV_CONFIG_DIR: path.join(tempRoot, 'config') };
    const installed = process.platform === "win32"
      ? await run("powershell.exe", ["-NoProfile", "-NonInteractive", "-ExecutionPolicy", "Bypass", "-File", installer], env, skillRoot)
      : await run("bash", [installer], env, skillRoot);
    if (installed.code !== 0) throw new Error(desktopT("libtv.installFailed", { message: compactError(installed) }));

    phase = 'preflight';
    const verify = (bin: string) => verifyLibtvCandidate(args => run(bin, args, env, tempRoot, 20_000), release.version);
    await verify(candidate);
    phase = 'activate';
    const backup = await withLibtvUpdateLock(async () => {
      if (existsSync(target)) {
        const current = await run(target, ['--version'], env, tempRoot);
        const currentVersion = parseLibtvVersion(current.stdout);
        if (currentVersion && compareVersions(currentVersion, release.version) > 0) throw new Error(`本机 ${currentVersion} 高于发布版本，不自动降级。`);
      }
      return promoteLibtvCandidate(candidate, target, verify);
    });
    record('complete', backup);
    return { ok: true, message: `${desktopT("libtv.installComplete", { version: release.version })}。${backup}` };
  } catch (error) {
    const message = `[${phase}] ${error instanceof Error ? error.message : String(error)}`;
    record('failed', message);
    return { ok: false, message };
  } finally {
    rmSync(tempRoot, { recursive: true, force: true });
  }
}

