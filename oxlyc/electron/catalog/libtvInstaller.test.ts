import { EventEmitter } from 'node:events';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { installLibtvFromOfficialSkill } from './libtvInstaller';
import { enterLibtvCommand } from './libtvUpdateGuard';
const mocks = vi.hoisted(() => ({ spawn: vi.fn(), fetch: vi.fn(), release: vi.fn() }));
vi.mock('node:child_process', () => ({ spawn: mocks.spawn }));
vi.mock('../hardenedFetch', () => ({ hardenedFetch: mocks.fetch }));
vi.mock('./libtvRelease', async original => ({ ...await original<typeof import('./libtvRelease')>(), getLibtvRelease: mocks.release }));

describe('LibTV staged official update', () => {
  let root: string, target: string, extracted: string[], version: string, failAfterSwap: boolean, missingFlag: boolean;
  beforeEach(() => {
    vi.resetAllMocks(); root = mkdtempSync(path.join(os.tmpdir(), 'libtv-update-test-'));
    target = path.join(root, process.platform === 'win32' ? 'libtv.exe' : 'libtv');
    writeFileSync(target, '1.1.3'); writeFileSync(path.join(root, 'credentials.json'), 'private-account'); writeFileSync(path.join(root, 'oxlyc-canvases.json'), 'project-bindings');
    vi.stubEnv('LIBTV_BIN', target); extracted = []; version = '1.2.0'; failAfterSwap = false; missingFlag = false;
    mocks.release.mockResolvedValue({ version: '1.2.0', skillUrl: 'https://liblibai-web-static.liblib.cloud/cli/release/skill.zip' });
    mocks.fetch.mockResolvedValue({ bytes: Buffer.from('archive fixture') });
    mocks.spawn.mockImplementation((command: string, args: string[], options: { env: NodeJS.ProcessEnv }) => {
      const child = Object.assign(new EventEmitter(), { stdout: new EventEmitter(), stderr: new EventEmitter(), kill: vi.fn() });
      queueMicrotask(() => {
        const index = args.indexOf(process.platform === 'win32' ? '-DestinationPath' : '-d');
        if (index >= 0) {
          const dir = args[index + 1]; extracted.push(dir); mkdirSync(path.join(dir, 'scripts'), { recursive: true });
          writeFileSync(path.join(dir, 'SKILL.md'), 'Index: commands/login.md');
          writeFileSync(path.join(dir, 'scripts/install.md'), 'Installation documentation moved; no login command here.');
          writeFileSync(path.join(dir, 'scripts', process.platform === 'win32' ? 'install-libtv-cli.ps1' : 'install-libtv-cli.sh'), 'LIBTV_CLI_INSTALL_DIR LIBTV_CLI_SKIP_PROFILE');
        } else if (command === 'powershell.exe' || command === 'bash') {
          const dir = options.env.LIBTV_CLI_INSTALL_DIR!; mkdirSync(dir, { recursive: true }); writeFileSync(path.join(dir, path.basename(target)), version);
        } else {
          const current = readFileSync(command, 'utf8');
          if (failAfterSwap && command === target && current === '1.2.0') { child.stderr.emit('data', 'broken executable'); child.emit('close', 1); return; }
          child.stdout.emit('data', args[0] === '--version' ? current : `login web account info model node download status video --page --page-size --project --run --node --out --model --open ${missingFlag ? '' : '--watermark'}`);
        }
        child.emit('close', 0);
      }); return child;
    });
  });
  afterEach(() => { vi.unstubAllEnvs(); rmSync(root, { recursive: true, force: true }); });
  const unchangedData = () => { expect(readFileSync(path.join(root, 'credentials.json'), 'utf8')).toBe('private-account'); expect(readFileSync(path.join(root, 'oxlyc-canvases.json'), 'utf8')).toBe('project-bindings'); };
  it('accepts reorganized documentation, stages through the official installer and retains the old binary', async () => {
    expect(await installLibtvFromOfficialSkill()).toMatchObject({ ok: true }); expect(readFileSync(target, 'utf8')).toBe('1.2.0');
    const backup = readdirSync(root).find(name => name.startsWith('oxlyc-cli-backup-'))!;
    expect(readFileSync(path.join(root, backup, path.basename(target)), 'utf8')).toBe('1.1.3');
    expect(JSON.parse(readFileSync(path.join(root, backup, 'update.json'), 'utf8')).state).toBe('complete');
    expect(mocks.spawn.mock.calls[1][2].env).toMatchObject({ LIBTV_CLI_VERSION: '1.2.0', LIBTV_CLI_SKIP_PROFILE: '1' });
    expect(mocks.spawn.mock.calls[1][2].env.LIBTV_CLI_INSTALL_DIR).not.toBe(root); expect(existsSync(extracted[0])).toBe(false); unchangedData();
  });
  it.each(['1.1.3', 'unknown'])('rejects wrong candidate version %s before replacing the working binary', async value => {
    version = value; expect(await installLibtvFromOfficialSkill()).toMatchObject({ ok: false, message: expect.stringContaining('preflight') }); expect(readFileSync(target, 'utf8')).toBe('1.1.3'); unchangedData();
  });
  it('rejects a missing required download capability before activation', async () => {
    missingFlag = true; expect(await installLibtvFromOfficialSkill()).toMatchObject({ ok: false }); expect(readFileSync(target, 'utf8')).toBe('1.1.3');
  });
  it('rolls back on post-swap verification failure and preserves account/project bytes', async () => {
    failAfterSwap = true; expect(await installLibtvFromOfficialSkill()).toMatchObject({ ok: false }); expect(readFileSync(target, 'utf8')).toBe('1.1.3'); unchangedData();
    const backup = readdirSync(root).find(name => name.startsWith('oxlyc-cli-backup-'))!; expect(JSON.parse(readFileSync(path.join(root, backup, 'update.json'), 'utf8')).state).toBe('rolled-back');
  });
  it('does not replace the binary during a CLI task', async () => {
    const leave = await enterLibtvCommand(); try { expect(await installLibtvFromOfficialSkill()).toMatchObject({ ok: false }); } finally { leave(); } expect(readFileSync(target, 'utf8')).toBe('1.1.3');
  });
  it('coalesces simultaneous updates', async () => { const first = installLibtvFromOfficialSkill(); expect(installLibtvFromOfficialSkill()).toBe(first); await first; expect(mocks.fetch).toHaveBeenCalledTimes(1); });
  it('does not install a release different from the requested version', async () => { expect(await installLibtvFromOfficialSkill('1.1.3')).toMatchObject({ ok: false }); expect(mocks.fetch).not.toHaveBeenCalled(); });
  it('does not run anything when release discovery fails', async () => { mocks.release.mockRejectedValue(new Error('offline')); expect(await installLibtvFromOfficialSkill()).toMatchObject({ ok: false, message: '[release] offline' }); expect(mocks.spawn).not.toHaveBeenCalled(); });
});
