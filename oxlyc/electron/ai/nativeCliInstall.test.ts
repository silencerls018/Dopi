import { describe, expect, it, vi } from 'vitest';
vi.mock('./nativeAccountNetwork', () => ({ buildNativeAccountEnv: () => ({ ...process.env }), nativeAccountProxyUrl: () => '' }));
vi.mock('./nativeCliRelease', async importOriginal => ({
  ...await importOriginal<typeof import('./nativeCliRelease')>(), readOfficialCliFile: vi.fn(),
}));
import { execFileSync } from 'node:child_process';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createHash } from 'node:crypto';
import { createServer } from 'node:http';
import type { AddressInfo } from 'node:net';
import { readOfficialCliFile } from './nativeCliRelease';
import { ensureNativeCli, installOfficialNativeCli, nativeInstallerEnvironment, OFFICIAL_CLI_INSTALLERS, readNativeCliVersion } from './nativeCliInstall';

const entry = { hostExe: 'fixture.exe', installDir: 'fixture' };
describe('on-demand official CLI installation', () => {
  it('opts out of AGY self-updates only in the version probe process', async () => {
    const root = mkdtempSync(join(tmpdir(), 'dopi-version-'));
    const script = join(root, 'check.cjs');
    const before = process.env.AGY_CLI_DISABLE_AUTO_UPDATE;
    try {
      writeFileSync(script, "if (process.env.AGY_CLI_DISABLE_AUTO_UPDATE !== 'true' || process.argv[2] !== '--version') process.exit(1); console.log('agy 1.2.3')");
      expect(await readNativeCliVersion({ hostExe: process.execPath, runtimeScript: script }, 'antigravity')).toBe('1.2.3');
      expect(process.env.AGY_CLI_DISABLE_AUTO_UPDATE).toBe(before);
    } finally { rmSync(root, { recursive: true, force: true }); }
  });
  it.skipIf(process.platform !== 'win32').each(['trae', 'antigravity', 'qoder'] as const)(
    'reports bytes while %s is downloading and preserves the verified file', async provider => {
      const content = Buffer.alloc(512 * 1024, 42);
      let finishTransfer: (() => void) | undefined;
      const server = createServer((_request, response) => {
        response.writeHead(200, { 'Content-Length': content.length });
        const halfway = content.length / 2;
        finishTransfer = () => response.end(content.subarray(halfway));
        response.write(content.subarray(0, halfway));
      });
      await new Promise<void>(resolve => server.listen(0, '127.0.0.1', resolve));
      const { port } = server.address() as AddressInfo;
      const hash = createHash('sha256').update(content).digest('hex');
      const script = `$out = Join-Path $env:TEMP 'payload.bin'
Invoke-WebRequest -Uri 'http://127.0.0.1:${port}/file' -OutFile $out -UseBasicParsing -TimeoutSec 10 -ErrorAction Stop
if ((Get-FileHash -Algorithm SHA256 -LiteralPath $out).Hash -ne '${hash}') { exit 1 }`;
      try {
        const report = vi.fn((progress: import('../shared/canvasClientSetup').ClientInstallProgress) => {
          if (progress.bytes && progress.bytes < content.length && finishTransfer) {
            finishTransfer();
            finishTransfer = undefined;
          }
        });
        vi.mocked(readOfficialCliFile).mockResolvedValueOnce(Buffer.from(script));
        await installOfficialNativeCli(provider, report);
        expect(report.mock.calls.some(([value]) => value.bytes && value.bytes < content.length)).toBe(true);
        expect(report).toHaveBeenCalledWith({ phase: 'downloading', bytes: content.length, total: content.length });
      } finally { server.closeAllConnections(); server.close(); }
    }, 15_000);
  it.skipIf(process.platform !== 'win32').each(['codex', 'workbuddy', 'qoder', 'antigravity', 'trae', 'minimax'] as const)(
    'runs the %s official bootstrap in Windows PowerShell with an intact UTF-8 user path', async provider => {
      const name = '用户 资料'
      const script = `$actual = [Text.Encoding]::UTF8.GetBytes('${name}')
if ([Convert]::ToBase64String($actual) -ne '${Buffer.from(name).toString('base64')}') { exit 1 }
`
      vi.mocked(readOfficialCliFile).mockResolvedValueOnce(Buffer.from(script))
      await installOfficialNativeCli(provider)
      expect(readOfficialCliFile).toHaveBeenLastCalledWith(provider, OFFICIAL_CLI_INSTALLERS[provider], expect.any(Number))
    })
  it.skipIf(process.platform !== 'win32').each(['', '\uFEFF'])('installs a UTF-8 MiniMax script in Windows PowerShell (BOM %j)', async bom => {
    const banner = '███╗   ███╗';
    const expected = Buffer.from(banner).toString('base64');
    const script = `$banner = '${banner}'
if ([Convert]::ToBase64String([Text.Encoding]::UTF8.GetBytes($banner)) -ne '${expected}') { exit 2 }
if ($env:npm_config_offline -eq 'true') { exit 3 }
`;
    vi.mocked(readOfficialCliFile).mockResolvedValueOnce(Buffer.from(bom + script));
    vi.stubEnv('OXLYC_DEVKIT_ROOT', 'offline-devkit');
    vi.stubEnv('npm_config_offline', 'true');
    try { await expect(installOfficialNativeCli('minimax')).resolves.toBeUndefined(); }
    finally { vi.unstubAllEnvs(); }
  });
  it.skipIf(process.platform !== 'win32')('extracts a verified MiniMax runtime containing long npm paths', async () => {
    const script = `Add-Type -AssemblyName System.IO.Compression.FileSystem
$zipPath = Join-Path $env:TEMP 'runtime.zip'
$zip = [IO.Compression.ZipFile]::Open($zipPath, 'Create')
try {
  $zip.CreateEntry('node/CHANGELOG.md') | Out-Null
  $zip.CreateEntry('node/node_modules/' + ('nested/' * 40) + 'index.js') | Out-Null
} finally { $zip.Dispose() }
$destination = Join-Path $env:TEMP 'node-extract'
Expand-Archive -LiteralPath $zipPath -DestinationPath $destination -Force
if (!(Test-Path (Join-Path $destination 'node/CHANGELOG.md'))) { exit 1 }
`;
    vi.mocked(readOfficialCliFile).mockResolvedValueOnce(Buffer.from(script));
    await expect(installOfficialNativeCli('minimax')).resolves.toBeUndefined();
  });
  it.skipIf(process.platform !== 'win32')('keeps versioned launchers usable under a Unicode profile', async () => {
    const script = `$root = Join-Path $env:TEMP '用户 测试'
New-Item -ItemType Directory -Path $root | Out-Null
$cmd = Join-Path $root '.mcode-launcher.cmd'
Set-Content -LiteralPath $cmd -Value ('@"' + $root + '\\node.exe" %*') -Encoding ASCII
Set-Content -LiteralPath (Join-Path $root '.mcode-launcher.ps1') -Value 'if ($args[0] -ne "中文 路径") { exit 1 }' -Encoding UTF8
& $cmd '中文 路径'
if ($LASTEXITCODE -ne 0) { exit 1 }
'receipt' | Set-Content -LiteralPath (Join-Path $root 'receipt') -Encoding UTF8
if ((Get-Content (Join-Path $root 'receipt')) -ne 'receipt') { exit 1 }
`;
    vi.mocked(readOfficialCliFile).mockResolvedValueOnce(Buffer.from(script));
    await expect(installOfficialNativeCli('minimax')).resolves.toBeUndefined();
  });
  it.skipIf(process.platform !== 'win32')('system PowerShell can load checksum and archive commands despite an inherited PowerShell 7 module path', () => {
    const base = { ...process.env, PSModulePath: 'C:\\missing-powershell-7-modules', ELECTRON_RUN_AS_NODE: '1' };
    const output = execFileSync('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command',
      "(Get-Command Get-FileHash -ErrorAction Stop).Name; (Get-Command Expand-Archive -ErrorAction Stop).Name"],
    { env: nativeInstallerEnvironment(base), windowsHide: true, encoding: 'utf8', timeout: 10000 });
    expect(output).toContain('Get-FileHash'); expect(output).toContain('Expand-Archive');
    expect(base.ELECTRON_RUN_AS_NODE).toBe('1');
  });
  it.each(['workbuddy', 'qoder', 'codex', 'antigravity'] as const)('reuses installed %s without network or an installer', async provider => {
    const install = vi.fn(), verify = vi.fn(async () => undefined);
    expect(await ensureNativeCli(provider, () => entry, '', { install, verify })).toBe(entry);
    expect(install).not.toHaveBeenCalled(); expect(verify).toHaveBeenCalledWith(entry, provider);
  });
  it('installs only once for concurrent requests and verifies the discovered result', async () => {
    let found: typeof entry | null = null;
    const install = vi.fn(async () => { await new Promise(resolve => setTimeout(resolve, 10)); found = entry; });
    const verify = vi.fn(async () => undefined);
    const prepare = () => ensureNativeCli('workbuddy', () => found, '', { install, verify, platform: 'win32' });
    expect(await Promise.all([prepare(), prepare()])).toEqual([entry, entry]);
    await prepare(); expect(install).toHaveBeenCalledTimes(1);
    expect(verify).toHaveBeenCalled();
  });
  it('does not overwrite broken installed software or a user-selected missing path', async () => {
    const install = vi.fn();
    await expect(ensureNativeCli('codex', () => entry, '', { install, verify: async () => { throw new Error('broken'); } })).rejects.toThrow('broken');
    await expect(ensureNativeCli('codex', () => null, 'selected.exe', { install })).rejects.toThrow('指定路径');
    expect(install).not.toHaveBeenCalled();
  });
  it('releases the in-flight operation after a failure so a later retry can succeed', async () => {
    let found: typeof entry | null = null;
    const install = vi.fn().mockRejectedValueOnce(new Error('offline')).mockImplementationOnce(async () => { found = entry; });
    const prepare = () => ensureNativeCli('qoder', () => found, '', { install, verify: async () => undefined, platform: 'win32' });
    await expect(prepare()).rejects.toThrow('offline');
    expect(await prepare()).toBe(entry); expect(install).toHaveBeenCalledTimes(2);
  });
  it('does not report an exit-zero installer as success without a usable entry', async () => {
    await expect(ensureNativeCli('antigravity', () => null, '', { install: async () => undefined, platform: 'win32' })).rejects.toThrow('未找到可用入口');
  });
  it('does not invoke a Windows installer on other platforms', async () => {
    const install = vi.fn();
    await expect(ensureNativeCli('qoder', () => null, '', { install, platform: 'darwin' })).rejects.toThrow('Windows');
    expect(install).not.toHaveBeenCalled();
  });
  it('uses fixed HTTPS installer URLs instead of renderer-provided commands', () => {
    expect(Object.keys(OFFICIAL_CLI_INSTALLERS)).toEqual(['workbuddy', 'qoder', 'codex', 'antigravity', 'minimax', 'trae']);
    for (const url of Object.values(OFFICIAL_CLI_INSTALLERS)) expect(url).toMatch(/^https:\/\//);
  });
});
