import { promises as fs } from 'node:fs';
import { isUtf8 } from 'node:buffer';
import os from 'node:os';
import path from 'node:path';
import { execFile, spawn } from 'node:child_process';
import { createInterface } from 'node:readline';
import { buildNativeAccountEnv, nativeAccountProxyUrl } from './nativeAccountNetwork';
import type { NativeCliProvider } from './nativeCliDiscovery';

import { isCanvasSetupClient, type ClientInstallProgress } from '../shared/canvasClientSetup';
import { readOfficialCliFile, officialArchiveSize, latestCanvasCliVersion } from './nativeCliRelease';
import { observeCliTransfers } from './nativeCliTransfer';
import { stopNativeCanvasProcess } from './nativeCanvas/processStop';
import { inactivityTimer } from './inactivityTimer';

type InstallerClient = NativeCliProvider | 'minimax' | 'trae' | 'doubaocli';
export const OFFICIAL_CLI_INSTALLERS: Record<Exclude<InstallerClient, 'doubaocli'>, string> = {
  workbuddy: 'https://www.codebuddy.cn/cli/install.ps1',
  qoder: 'https://qoder.com/install.ps1',
  codex: 'https://chatgpt.com/codex/install.ps1',
  antigravity: 'https://antigravity.google/cli/install.ps1',
  minimax: 'https://filecdn.minimax.chat/public/install.ps1',
  trae: 'https://trae.cn/trae-cli/install_v2.ps1',
};
const labels = { workbuddy: 'CodeBuddy', qoder: 'Qoder', codex: 'Codex', antigravity: 'Antigravity', minimax: 'MiniMax Code', trae: 'TRAE CLI', doubaocli: '豆包官方 CLI' };
type Entry = { hostExe: string; runtimeScript?: string };
type Dependencies = {
  install?: (provider: NativeCliProvider) => Promise<void>;
  verify?: (entry: Entry, provider: NativeCliProvider) => Promise<void>;
  platform?: NodeJS.Platform;
};
const pending = new Map<NativeCliProvider, Promise<Entry>>();

/** Only called from explicit enable/sign-in, or restoration of an enabled provider.
 * Never upgrade/reinstall a present client or retry a bad custom path by overwriting it. */
export async function ensureNativeCli<T extends Entry>(provider: NativeCliProvider, resolve: () => T | null,
  explicitPath = '', dependencies: Dependencies = {}): Promise<T> {
  const current = resolve();
  if (current) {
    await (dependencies.verify || verifyNativeCli)(current, provider);
    return current;
  }
  if (explicitPath) throw new Error(`${labels[provider]} 指定路径不可用，请选择有效文件或恢复自动检测。`);
  const active = pending.get(provider);
  if (active) { await active; const entry = resolve(); if (entry) return entry; throw new Error(`${labels[provider]} 安装后未找到可用入口。`); }
  if ((dependencies.platform || process.platform) !== 'win32') throw new Error(`${labels[provider]} 未安装。当前自动安装支持 Windows，请先从官网安装该 CLI。`);
  const operation = (async () => {
    await (dependencies.install || installOfficialNativeCli)(provider);
    const entry = resolve();
    if (!entry) throw new Error(`${labels[provider]} 安装已结束，但未找到可用入口。请刷新检测或选择安装位置。`);
    await (dependencies.verify || verifyNativeCli)(entry, provider);
    return entry;
  })();
  pending.set(provider, operation);
  try { return await operation; } finally { if (pending.get(provider) === operation) pending.delete(provider); }
}

export async function verifyNativeCli(entry: Entry, provider: NativeCliProvider): Promise<void> {
  await readNativeCliVersion(entry, provider);
}

export async function readNativeCliVersion(entry: Entry, provider: InstallerClient, timeout = 20_000): Promise<string> {
  let command = entry.hostExe;
  let args = entry.runtimeScript ? [entry.runtimeScript, '--version'] : ['--version'];
  const batch = /\.(cmd|bat)$/i.test(command);
  if (batch) {
    if (/["%\r\n]/.test(command)) throw new Error(`${labels[provider]} 启动路径包含不支持的字符。`);
    args = ['/d', '/s', '/c', `""${command}" --version"`]; command = 'cmd.exe';
  }
  const env = buildNativeAccountEnv(provider);
  delete env.NODE_OPTIONS;
  delete env.ELECTRON_RUN_AS_NODE;
  if (entry.runtimeScript && entry.hostExe === process.execPath && process.versions.electron) env.ELECTRON_RUN_AS_NODE = '1';
  if (provider === 'qoder' && entry.runtimeScript && /^qoder(?: cn)?\.exe$/i.test(path.basename(entry.hostExe))) env.ELECTRON_RUN_AS_NODE = '1';
  env.DISABLE_AUTOUPDATER = '1';
  if (provider === 'antigravity') env.AGY_CLI_DISABLE_AUTO_UPDATE = 'true';
  return new Promise((resolve, reject) => {
    execFile(command, args, { env, windowsHide: true, windowsVerbatimArguments: batch, timeout, maxBuffer: 64 * 1024 }, (error, stdout, stderr) => {
      const version = /(?:^|[^\w.])v?(\d+\.\d+(?:\.\d+)?(?:-[\w.-]+)?(?:\+[\w.-]+)?)\b/.exec(`${stdout}\n${stderr}`)?.[1];
      if (error || !version) reject(new Error(`无法读取 ${labels[provider]} 的客户端版本，请检查安装位置后重试。`));
      else resolve(version);
    });
  });
}

// The official installers own architecture selection, archive verification,
// extraction and user-local placement. No administrator elevation or npm needed.
export const WINDOWS_INSTALL_WRAPPER = String.raw`param([string]$InstallerFile, [switch]$MiniMax, [switch]$ReportDownloads)
$ErrorActionPreference = 'Stop'
$ProgressPreference = 'SilentlyContinue'
[Console]::OutputEncoding = [System.Text.UTF8Encoding]::new()
$env:PSModulePath = (Join-Path $PSHOME 'Modules') + ';' + $env:PSModulePath
[Net.ServicePointManager]::SecurityProtocol = [Net.SecurityProtocolType]::Tls12
if ($env:DOPI_INSTALL_PROXY) {
  $proxy = [Net.WebProxy]::new($env:DOPI_INSTALL_PROXY)
  [Net.WebRequest]::DefaultWebProxy = $proxy
  $PSDefaultParameterValues['Invoke-WebRequest:Proxy'] = $env:DOPI_INSTALL_PROXY
  $PSDefaultParameterValues['Invoke-RestMethod:Proxy'] = $env:DOPI_INSTALL_PROXY
} else {
  [Net.WebRequest]::DefaultWebProxy = [Net.WebProxy]::new()
}
$PSDefaultParameterValues['Invoke-WebRequest:UseBasicParsing'] = $true
$PSDefaultParameterValues['Invoke-RestMethod:UseBasicParsing'] = $true
$PSDefaultParameterValues['Invoke-WebRequest:TimeoutSec'] = 300
$PSDefaultParameterValues['Invoke-RestMethod:TimeoutSec'] = 60
if ($ReportDownloads) {
  # These installers use Invoke-WebRequest -OutFile for their verified binary
  # assets. Emit byte counts while the file is still open, even on NTFS.
  function Invoke-WebRequest {
    [CmdletBinding()]
    param([Uri]$Uri, [string]$OutFile, [switch]$UseBasicParsing, [int]$TimeoutSec = 300, [string]$Proxy)
    if (!$OutFile) { return Microsoft.PowerShell.Utility\Invoke-WebRequest @PSBoundParameters }
    $request = [Net.HttpWebRequest]::CreateHttp($Uri)
    $request.Timeout = $request.ReadWriteTimeout = $TimeoutSec * 1000
    if ($Proxy) { $request.Proxy = [Net.WebProxy]::new($Proxy) }
    $response = $request.GetResponse()
    try {
      $source = $response.GetResponseStream()
      $target = [IO.File]::Create($OutFile)
      try {
        $buffer = New-Object byte[] 131072
        $clock = [Diagnostics.Stopwatch]::StartNew()
        [long]$received = 0
        while (($count = $source.Read($buffer, 0, $buffer.Length)) -gt 0) {
          $target.Write($buffer, 0, $count)
          $received += $count
          if ($received -eq $count -or $clock.ElapsedMilliseconds -ge 750) {
            [Console]::WriteLine("DOPI_DOWNLOAD $received $($response.ContentLength)")
            $clock.Restart()
          }
        }
        if ($response.ContentLength -ge 0 -and $received -ne $response.ContentLength) { throw 'Incomplete download.' }
        [Console]::WriteLine("DOPI_DOWNLOAD $received $($response.ContentLength)")
      } finally { $target.Dispose(); $source.Dispose() }
    } finally { $response.Dispose() }
  }
}
if ($MiniMax) {
  # The vendor verifies its Node ZIP first. Windows PowerShell 5.1's
  # Expand-Archive fails on npm's deeply nested paths on default Windows.
  function Expand-Archive([string]$LiteralPath, [string]$DestinationPath, [switch]$Force) {
    $tar = Join-Path $env:SystemRoot 'System32\tar.exe'
    if (!(Test-Path -LiteralPath $tar -PathType Leaf)) { throw 'Windows tar.exe is required.' }
    [IO.Directory]::CreateDirectory($DestinationPath) | Out-Null
    & $tar -xf $LiteralPath -C $DestinationPath
    if ($LASTEXITCODE -ne 0) { throw 'Could not extract the verified MiniMax runtime archive.' }
  }
  # MiniMax 0.7.x emits paired launchers. Its ASCII batch file loses a
  # non-ASCII Node path. Delegate that batch entry to its Unicode sibling.
  function Set-Content {
    param($LiteralPath, $Value, $Encoding)
    if ($Encoding -eq 'ASCII' -and $LiteralPath -match '[\\/]\.mcode(?:-tools)?-launcher\.cmd$' -and $Value -match '[^\x00-\x7f]') {
      $PSBoundParameters['Value'] = '@echo off' + [Environment]::NewLine +
        '"%SystemRoot%\System32\WindowsPowerShell\v1.0\powershell.exe" -NoProfile -ExecutionPolicy Bypass -File "%~dpn0.ps1" %*' +
        [Environment]::NewLine + 'exit /b %ERRORLEVEL%'
    }
    if ($MyInvocation.ExpectingInput) { $input | Microsoft.PowerShell.Management\Set-Content @PSBoundParameters @args }
    else { Microsoft.PowerShell.Management\Set-Content @PSBoundParameters @args }
  }
}
& $InstallerFile
if ($LASTEXITCODE -and $LASTEXITCODE -ne 0) { exit $LASTEXITCODE }
`;

export function nativeInstallerEnvironment(base: NodeJS.ProcessEnv): NodeJS.ProcessEnv {
  const env = { ...base };
  for (const key of Object.keys(env)) {
    if (/^(?:ELECTRON_RUN_AS_NODE|NODE_OPTIONS|CODEX_RELEASE|CODEX_INSTALLER_USE_RELEASES_OPENAI_COM|PSModulePath)$/i.test(key)) delete env[key];
  }
  env.CODEX_NON_INTERACTIVE = '1';
  return env;
}

type ReportProgress = (progress: ClientInstallProgress) => void;
const installers = new Map<InstallerClient, { result: Promise<void>; listeners: Set<ReportProgress> }>();

/** Legacy account setup and both canvas views share the same vendor installer process. */
export function installOfficialNativeCli(provider: InstallerClient, report?: ReportProgress): Promise<void> {
  const running = installers.get(provider);
  if (running) {
    if (report) running.listeners.add(report);
    return running.result;
  }
  const listeners = new Set<ReportProgress>(report ? [report] : []);
  const result = runOfficialInstaller(provider, progress => {
    for (const listener of listeners) listener(progress);
  }).finally(() => installers.delete(provider));
  installers.set(provider, { result, listeners });
  return result;
}

async function runOfficialInstaller(provider: InstallerClient, report: ReportProgress): Promise<void> {
  if (provider === 'doubaocli') return (await import('./doubaoCli/install')).installDoubaoCli(report);
  const windows = process.platform === 'win32';
  if (!windows && !['darwin', 'linux'].includes(process.platform))
    throw new Error(`当前系统不支持自动安装 ${labels[provider]}。`);
  const proxy = nativeAccountProxyUrl(provider);
  if (windows && proxy && !/^https?:\/\//i.test(proxy)) throw new Error('官方 Windows 安装器需要 HTTP 代理。请为此账号选择直连，或在全局代理中设置 HTTP 地址后重试。');
  const url = windows ? OFFICIAL_CLI_INSTALLERS[provider] : provider === 'qoder' ? 'https://qoder.com/install' : OFFICIAL_CLI_INSTALLERS[provider].replace(/\.ps1$/, '.sh');
  const temp = await fs.mkdtemp(path.join(os.tmpdir(), 'dopi-cli-install-'));
  try {
    const bytes = await readOfficialCliFile(provider, url, 512 * 1024);
    if (bytes.length < 100 || /^\s*<(?:!doctype|html)/i.test(bytes.toString('utf8', 0, 512))) throw new Error('下载的官方安装程序无效，请重试。');
    const file = path.join(temp, windows ? 'official.ps1' : 'official.sh');
    // PowerShell 5.1 needs a BOM to read UTF-8 banners under an ANSI code page.
    // Authenticode-signed bootstraps must retain their original bytes.
    const utf8Bom = Buffer.from([0xef, 0xbb, 0xbf]);
    const needsBom = windows && isUtf8(bytes) && bytes.some(byte => byte >= 0x80)
      && !bytes.subarray(0, 3).equals(utf8Bom) && !bytes.includes('# SIG # Begin signature block');
    await fs.writeFile(file, needsBom ? Buffer.concat([utf8Bom, bytes]) : bytes, { mode: 0o600 });
    const wrapper = path.join(temp, 'install.ps1');
    if (windows) await fs.writeFile(wrapper, WINDOWS_INSTALL_WRAPPER);
    const env = nativeInstallerEnvironment(buildNativeAccountEnv(provider));
    Object.assign(env, { DOPI_INSTALL_PROXY: proxy, TEMP: temp, TMP: temp, TMPDIR: temp, npm_config_cache: path.join(temp, 'npm-cache') });
    // An explicit online installation must not inherit the devkit's offline-only npm cache.
    if (env.OXLYC_DEVKIT_ROOT) {
      for (const key of Object.keys(env)) if (key.toLowerCase() === 'npm_config_offline') delete env[key];
    }
    // The bootstrap is small. Show payload progress only once the vendor starts the client download.
    report({ phase: 'downloading' });
    let latest: Promise<string> | undefined;
    let deadline: ReturnType<typeof inactivityTimer> | undefined;
    const streamed = windows && (provider === 'trae' || provider === 'antigravity' || provider === 'qoder');
    const stopObserving = !streamed && isCanvasSetupClient(provider) ? observeCliTransfers(temp, value => {
      deadline?.progress(); report(value);
    }, name =>
      officialArchiveSize(provider, name, () => latest ||= latestCanvasCliVersion(provider))) : () => {};
    try {
      await new Promise<void>((resolve, reject) => {
        const child = windows
          ? spawn('powershell.exe', ['-NoLogo', '-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-File', wrapper, '-InstallerFile', file,
            ...(provider === 'minimax' ? ['-MiniMax'] : []), ...(streamed ? ['-ReportDownloads'] : [])],
            { cwd: temp, env, windowsHide: true, stdio: 'pipe' })
          : spawn('/bin/bash', [file], { cwd: temp, env, detached: true, stdio: 'pipe' });
        child.stdin.end();
        // Do not relay installer output, which may include proxy URLs or local paths.
        createInterface({ input: child.stdout, crlfDelay: Infinity }).on('line', line => {
          deadline?.progress();
          const progress = streamed && /^DOPI_DOWNLOAD (\d+) (-?\d+)$/.exec(line);
          if (progress) report({ phase: 'downloading', bytes: Number(progress[1]), total: Number(progress[2]) > 0 ? Number(progress[2]) : undefined });
          if (provider === 'minimax' && line.includes('[5/5]')) report({ phase: 'installing' });
        });
        child.stderr.resume();
        let timedOut = false;
        deadline = inactivityTimer(15 * 60_000, () => {
          timedOut = true;
          void stopNativeCanvasProcess(child).catch(() => child.kill());
        });
        child.once('error', error => { deadline?.clear(); reject(error); });
        child.once('close', code => {
          deadline?.clear();
          if (code === 0 && !timedOut) resolve();
          else if (timedOut) reject(new Error(`${labels[provider]} 安装超时，可重试或查看官方安装说明。`));
          else reject(new Error(`${labels[provider]} 安装器异常退出（${code ?? '进程中断'}），可重试或查看官方安装说明。`));
        });
      });
    } finally { stopObserving(); }
    report({ phase: 'installing' });
  } finally { await fs.rm(temp, { recursive: true, force: true, maxRetries: 3 }).catch(() => {}); }
}
