import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { promises as fs } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { randomUUID } from 'node:crypto';
import type { OfficialInstalledRuntime } from './officialRuntimeTrust';
import type { InstalledRuntime } from './portable/store';
import type { HermesRuntimeManager } from './runtimeManager';

const mocks = vi.hoisted(() => ({
  entries: new Map<string, unknown>(), create: vi.fn(), load: vi.fn(), readIdentity: vi.fn(), build: vi.fn(), fetch: vi.fn(), fetchAt: vi.fn(),
  select: vi.fn(), selected: undefined as unknown,
}));
vi.mock('./officialRuntimeTrust', () => ({ OfficialRuntimeTrust: class {
  create = mocks.create; load = mocks.load; readIdentity = mocks.readIdentity;
} }));
vi.mock('./officialRuntimeBuilder', () => ({ buildOfficialRuntime: mocks.build }));
vi.mock('./officialRelease', () => ({ fetchOfficialHermesRelease: mocks.fetch, fetchOfficialHermesReleaseAt: mocks.fetchAt }));
vi.mock('./portableRuntimeBinding', () => ({
  selectPortableRuntime: (runtime: unknown) => { mocks.selected = runtime; mocks.select(runtime); },
  getSelectedPortableRuntime: () => mocks.selected,
}));
vi.mock('./runtimeUpdate', () => ({ hermesTargetIsOlder: (current: string, next: string) => Number(next.split('.')[2]) < Number(current.split('.')[2]) }));
import { OfficialRuntimeController } from './officialRuntimeController';

const roots: string[] = [];
const runtime = { python: 'python.exe', bootstrap: 'bootstrap.py', worker: 'worker.py', repo: 'repo', sitePackages: 'site', desktop: 'desktop' };
const identity = { version: '0.22.6', sha: 'a'.repeat(40), tagName: 'v0.22.6' };
function installed(directory: string, slot: string): OfficialInstalledRuntime {
  const root = path.join(directory, 'versions', slot, 'payload');
  return { root, slot, release: { root, slot, distribution: 'official', releaseId: `official-${slot}`, hermes: identity, tagName: identity.tagName, runtime } };
}
beforeEach(() => {
  vi.resetAllMocks(); mocks.entries.clear(); mocks.selected = undefined;
  mocks.fetch.mockResolvedValue(identity);
  mocks.fetchAt.mockResolvedValue(identity);
  mocks.readIdentity.mockResolvedValue(identity);
  mocks.build.mockResolvedValue({ runtime, sourceArchiveSha256: 'b'.repeat(64) });
  mocks.create.mockImplementation(async (versionDirectory: string) => {
    const result = installed(path.dirname(path.dirname(versionDirectory)), path.basename(versionDirectory));
    mocks.entries.set(versionDirectory, result); return result;
  });
  mocks.load.mockImplementation(async (versionDirectory: string) => {
    if (!mocks.entries.has(versionDirectory)) throw Error('INVENTORY_INVALID');
    return mocks.entries.get(versionDirectory);
  });
});
afterEach(async () => { for (const root of roots.splice(0)) await fs.rm(root, { recursive: true, force: true }); });
async function fixture(existing = false, hooks: Partial<ConstructorParameters<typeof OfficialRuntimeController>[0]> = {}) {
  const directory = await fs.mkdtemp(path.join(os.tmpdir(), 'official-controller-test-')); roots.push(directory);
  const manager = {
    verifyPortableCandidate: vi.fn().mockResolvedValue(undefined), prepareForUpdate: vi.fn().mockResolvedValue(undefined),
    pauseForUpdate: vi.fn().mockResolvedValue(undefined), suspendForUpdate: vi.fn().mockResolvedValue(undefined),
    restartForUpdateValidation: vi.fn().mockResolvedValue(undefined), resumeStartup: vi.fn(), cancelUpdatePreparation: vi.fn(),
    hasRunningProcesses: vi.fn().mockReturnValue(false),
  };
  const base = { root: path.join(directory, 'stable'), slot: 'stable', release: { releaseId: 'stable', hermes: { version: '0.22.5', sha: 'b'.repeat(40) } } } as InstalledRuntime;
  const account = vi.fn(), license = vi.fn(), toolchain = vi.fn().mockResolvedValue(base), progress = vi.fn();
  let previous: OfficialInstalledRuntime | undefined;
  if (existing) {
    previous = installed(directory, randomUUID()); mocks.entries.set(path.dirname(previous.root), previous);
    await fs.writeFile(path.join(directory, 'active.json'), JSON.stringify({ schema: 1, slot: previous.slot }));
  }
  const controller = new OfficialRuntimeController({ directory, manager: manager as unknown as HermesRuntimeManager,
    assertAccount: account, assertUpdateAccess: license, toolchain, progress, ...hooks });
  return { directory, manager, base, account, license, toolchain, progress, previous, controller };
}
describe('official runtime transactional activation', () => {
  it('rechecks update access after the long build before changing any running service', async () => {
    const f = await fixture(true); await f.controller.load(); mocks.select.mockClear();
    f.license.mockImplementationOnce(() => {}).mockImplementationOnce(() => { throw Error('INVITATION_REQUIRED'); });
    await expect(f.controller.install()).rejects.toThrow('INVITATION_REQUIRED');
    expect(mocks.build).toHaveBeenCalledOnce();
    expect(f.manager.prepareForUpdate).not.toHaveBeenCalled(); expect(f.manager.pauseForUpdate).not.toHaveBeenCalled();
    expect(mocks.select).not.toHaveBeenCalled(); expect(f.controller.current()).toEqual(f.previous);
  });
  it('missing signed tool cache never implicitly changes an active official distribution', async () => {
    const f = await fixture(true); await f.controller.load(); mocks.select.mockClear();
    f.toolchain.mockRejectedValueOnce(Object.assign(Error('RUNTIME_DOWNLOAD_REQUIRED'), { code: 'RUNTIME_DOWNLOAD_REQUIRED' }));
    await expect(f.controller.install()).rejects.toThrow('OFFICIAL_RUNTIME_TOOLCHAIN_MISSING');
    expect(f.toolchain).toHaveBeenCalledWith(false);
    expect(mocks.build).not.toHaveBeenCalled(); expect(mocks.select).not.toHaveBeenCalled();
    expect(f.manager.prepareForUpdate).not.toHaveBeenCalled(); expect(f.manager.pauseForUpdate).not.toHaveBeenCalled();
    expect(f.controller.current()).toEqual(f.previous);
  });
  it('repairs a cold corrupt payload from authenticated identity without executing the damaged slot', async () => {
    const f = await fixture(true); mocks.load.mockRejectedValueOnce(Error('INVENTORY_INVALID'));
    const result = await f.controller.install(identity);
    expect(mocks.fetchAt).toHaveBeenCalledWith(identity, expect.any(AbortSignal));
    expect(f.license).not.toHaveBeenCalled(); expect(f.toolchain).toHaveBeenCalledWith(false);
    expect(mocks.select).not.toHaveBeenCalledWith(f.previous);
    expect(f.controller.current()).toEqual(result);
  });
  it('keeps authenticated recovery identity visible without admitting damaged program bytes', async () => {
    const f = await fixture(true); mocks.load.mockRejectedValueOnce(Error('INVENTORY_INVALID'));
    await expect(f.controller.load()).rejects.toThrow('INVENTORY_INVALID');
    expect(f.controller.current()).toBeUndefined(); expect(mocks.select).not.toHaveBeenCalled();
    expect(f.controller.selectedIdentityStatus()).toEqual(identity);
    expect(f.controller.hasSelectedDistribution()).toBe(true); expect(f.controller.snapshot()?.phase).toBe('error');
  });
  it('does not expose untrusted receipt identity for the repair UI', async () => {
    const f = await fixture(true); mocks.load.mockRejectedValueOnce(Error('INVALID_RECEIPT'));
    mocks.readIdentity.mockRejectedValueOnce(Error('INVALID_RECEIPT'));
    await expect(f.controller.load()).rejects.toThrow('INVALID_RECEIPT');
    expect(f.controller.current()).toBeUndefined(); expect(f.controller.selectedIdentityStatus()).toBeUndefined();
    expect(mocks.select).not.toHaveBeenCalled();
  });
  it('publishes official build phases and percentage through validation and startup', async () => {
    const f = await fixture();
    mocks.build.mockImplementationOnce(async options => {
      options.onProgress({ phase: 'building', percent: 55, message: '正在构建官方界面…' });
      return { runtime, sourceArchiveSha256: 'b'.repeat(64) };
    });
    await f.controller.install();
    expect(f.progress).toHaveBeenCalledWith(expect.objectContaining({ phase: 'verifying', percent: 55, message: '正在构建官方界面…' }));
    expect(f.progress).toHaveBeenCalledWith(expect.objectContaining({ phase: 'verifying', percent: 90 }));
    expect(f.progress).toHaveBeenCalledWith(expect.objectContaining({ phase: 'starting', percent: 95 }));
    expect(f.progress).toHaveBeenLastCalledWith(expect.objectContaining({ phase: 'ready', percent: 100 }));
  });
  it('refuses repair metadata not matching the local authenticated identity', async () => {
    const f = await fixture(true);
    await expect(f.controller.install({ ...identity, sha: 'c'.repeat(40) })).rejects.toThrow('OFFICIAL_RELEASE_IDENTITY_CHANGED');
    expect(mocks.fetchAt).not.toHaveBeenCalled(); expect(mocks.build).not.toHaveBeenCalled();
  });
  it('cannot repair corrupt code using its pause verb while old processes are still alive', async () => {
    const f = await fixture(true); mocks.load.mockRejectedValueOnce(Error('INVENTORY_INVALID'));
    f.manager.hasRunningProcesses.mockReturnValue(true);
    await expect(f.controller.install(identity)).rejects.toThrow('RUNTIME_REPAIR_REQUIRES_RESTART');
    expect(mocks.build).not.toHaveBeenCalled(); expect(f.manager.pauseForUpdate).not.toHaveBeenCalled();
  });
  it('explicit signed stable recovery clears a corrupt official selection without loading its code', async () => {
    const f = await fixture(true); mocks.load.mockRejectedValueOnce(Error('INVENTORY_INVALID'));
    await expect(f.controller.load()).rejects.toThrow('INVENTORY_INVALID');
    await f.controller.switchToStable(f.base);
    await expect(fs.stat(path.join(f.directory, 'active.json'))).rejects.toMatchObject({ code: 'ENOENT' });
    expect(mocks.select).toHaveBeenLastCalledWith(f.base);
    expect(f.controller.current()).toBeUndefined(); expect(f.manager.pauseForUpdate).not.toHaveBeenCalled();
  });
  it('repairs the exact admitted official version rather than implicitly upgrading it', async () => {
    const f = await fixture(true); await f.controller.load();
    await f.controller.install(identity);
    expect(mocks.fetchAt).toHaveBeenCalledWith(identity, expect.any(AbortSignal));
    expect(mocks.fetch).not.toHaveBeenCalled();
  });
  it('refuses an official tag whose identity changed without stopping the current service', async () => {
    const f = await fixture(true); await f.controller.load();
    mocks.fetchAt.mockRejectedValueOnce(Error('OFFICIAL_RELEASE_IDENTITY_CHANGED'));
    await expect(f.controller.install(identity)).rejects.toThrow('OFFICIAL_RELEASE_IDENTITY_CHANGED');
    expect(mocks.build).not.toHaveBeenCalled();
    expect(f.manager.pauseForUpdate).not.toHaveBeenCalled();
    expect(f.controller.current()).toEqual(f.previous);
  });
  it('preflights and re-verifies before handoff, then persists only after restart acceptance', async () => {
    const f = await fixture(), result = await f.controller.install();
    expect(f.manager.verifyPortableCandidate).toHaveBeenCalledWith(result, expect.any(AbortSignal));
    expect(mocks.load).toHaveBeenCalledTimes(2);
    expect(f.manager.verifyPortableCandidate.mock.invocationCallOrder[0]).toBeLessThan(f.manager.pauseForUpdate.mock.invocationCallOrder[0]);
    expect(mocks.load.mock.invocationCallOrder[0]).toBeLessThan(f.manager.pauseForUpdate.mock.invocationCallOrder[0]);
    expect(f.manager.restartForUpdateValidation.mock.invocationCallOrder[0]).toBeLessThan(mocks.load.mock.invocationCallOrder[1]);
    expect(JSON.parse(await fs.readFile(path.join(f.directory, 'active.json'), 'utf8'))).toEqual({ schema: 1, slot: result.slot });
    expect(f.controller.current()).toEqual(result);
    expect(f.controller.snapshot()?.phase).toBe('ready');
    expect(f.controller.busy()).toBe(false);
  });
  it('keeps the existing runtime running when candidate preflight fails', async () => {
    const f = await fixture(true); await f.controller.load();
    f.manager.verifyPortableCandidate.mockRejectedValueOnce(Error('PREFLIGHT_FAILED'));
    await expect(f.controller.install()).rejects.toThrow('PREFLIGHT_FAILED');
    expect(f.manager.pauseForUpdate).not.toHaveBeenCalled();
    expect(f.manager.suspendForUpdate).not.toHaveBeenCalled();
    expect(f.controller.current()).toEqual(f.previous);
    expect(f.controller.snapshot()).toMatchObject({ phase: 'error' });
    expect(JSON.parse(await fs.readFile(path.join(f.directory, 'active.json'), 'utf8')).slot).toBe(f.previous?.slot);
    expect(await fs.readdir(path.join(f.directory, 'versions'))).toEqual([]);
  });
  it('rolls back the selection and service when the new runtime cannot start', async () => {
    const f = await fixture(true); await f.controller.load();
    f.manager.restartForUpdateValidation.mockRejectedValueOnce(Error('NEW_START_FAILED'));
    await expect(f.controller.install()).rejects.toThrow('NEW_START_FAILED');
    expect(mocks.select).toHaveBeenLastCalledWith(f.previous);
    expect(f.manager.restartForUpdateValidation).toHaveBeenCalledTimes(2);
    expect(f.controller.current()).toEqual(f.previous);
    expect(JSON.parse(await fs.readFile(path.join(f.directory, 'active.json'), 'utf8')).slot).toBe(f.previous?.slot);
  });
  it('restores stable when the first official activation fails', async () => {
    const f = await fixture(); f.manager.restartForUpdateValidation.mockRejectedValueOnce(Error('NEW_START_FAILED'));
    await expect(f.controller.install()).rejects.toThrow('NEW_START_FAILED');
    expect(mocks.select).toHaveBeenLastCalledWith(f.base);
    expect(f.controller.current()).toBeUndefined();
    await expect(fs.stat(path.join(f.directory, 'active.json'))).rejects.toMatchObject({ code: 'ENOENT' });
  });
  it('surfaces rollback failure and retains candidate evidence', async () => {
    const f = await fixture(); f.manager.restartForUpdateValidation.mockRejectedValue(Error('START_FAILED'));
    await expect(f.controller.install()).rejects.toThrow('OFFICIAL_RUNTIME_ROLLBACK_FAILED');
    expect(await fs.readdir(path.join(f.directory, 'versions'))).toHaveLength(1);
    expect(f.controller.snapshot()).toMatchObject({ phase: 'error' });
  });
  it('retains the candidate when build child termination cannot be confirmed', async () => {
    const f = await fixture();
    mocks.build.mockRejectedValueOnce(Object.assign(Error('OFFICIAL_BUILD_PROCESS_CLEANUP_FAILED'), { preserveCandidate: true }));
    await expect(f.controller.install()).rejects.toThrow('OFFICIAL_BUILD_PROCESS_CLEANUP_FAILED');
    expect(await fs.readdir(path.join(f.directory, 'versions'))).toHaveLength(1);
    expect(f.manager.pauseForUpdate).not.toHaveBeenCalled();
  });
  it('restores selection if cancelled during pause and does not restart after logout', async () => {
    const f = await fixture(true); await f.controller.load();
    f.manager.pauseForUpdate.mockImplementationOnce(async () => f.controller.cancel());
    await expect(f.controller.install()).rejects.toThrow('RUNTIME_OPERATION_CANCELLED');
    expect(mocks.select).toHaveBeenLastCalledWith(f.previous);
    expect(f.manager.suspendForUpdate).toHaveBeenCalled();
    expect(f.manager.restartForUpdateValidation).not.toHaveBeenCalled();
    expect(f.manager.cancelUpdatePreparation).toHaveBeenCalled();
    expect(f.controller.snapshot()).toBeUndefined();
  });
  it('rejects concurrent checks and installation', async () => {
    const f = await fixture(); let resolve!: (value: typeof identity) => void;
    mocks.fetch.mockReturnValueOnce(new Promise(r => { resolve = r; }));
    const first = f.controller.checkLatest();
    await vi.waitFor(() => expect(mocks.fetch).toHaveBeenCalled());
    await expect(f.controller.install()).rejects.toThrow('RUNTIME_OPERATION_IN_PROGRESS');
    resolve(identity); await first;
    expect(f.controller.busy()).toBe(false);
  });
  it('validates the stored receipt at cold start and never silently chooses a corrupt slot', async () => {
    const f = await fixture(true);
    mocks.load.mockRejectedValueOnce(Error('INVENTORY_INVALID'));
    await expect(f.controller.load()).rejects.toThrow('INVENTORY_INVALID');
    expect(mocks.select).not.toHaveBeenCalled();
    expect(f.manager.resumeStartup).not.toHaveBeenCalled();
  });
  it.each([{ schema: 1, slot: '../outside' }, { schema: 1, slot: randomUUID(), extra: true }, null])('rejects malformed selector %j', async value => {
    const f = await fixture(); await fs.writeFile(path.join(f.directory, 'active.json'), JSON.stringify(value));
    await expect(f.controller.load()).rejects.toThrow('INVALID_OFFICIAL_RUNTIME_SELECTION');
    expect(mocks.load).not.toHaveBeenCalled();
  });
  it('rejects selector hardlinks', async () => {
    const f = await fixture(true); await fs.link(path.join(f.directory, 'active.json'), path.join(f.directory, 'alias.json'));
    await expect(f.controller.load()).rejects.toThrow('INVALID_OFFICIAL_RUNTIME_SELECTION');
  });
  it('switches back to verified stable and clears the official startup selector', async () => {
    const f = await fixture(true); await f.controller.load();
    await f.controller.switchToStable(f.base);
    expect(mocks.select).toHaveBeenLastCalledWith(f.base);
    expect(f.controller.current()).toBeUndefined();
    await expect(fs.stat(path.join(f.directory, 'active.json'))).rejects.toMatchObject({ code: 'ENOENT' });
    expect(f.manager.restartForUpdateValidation).toHaveBeenCalledTimes(1);
  });
  it('restores official if the stable switch fails to start', async () => {
    const f = await fixture(true); await f.controller.load();
    f.manager.restartForUpdateValidation.mockRejectedValueOnce(Error('STABLE_START_FAILED'));
    await expect(f.controller.switchToStable(f.base)).rejects.toThrow('STABLE_START_FAILED');
    expect(mocks.select).toHaveBeenLastCalledWith(f.previous);
    expect(f.controller.current()).toEqual(f.previous);
    expect(JSON.parse(await fs.readFile(path.join(f.directory, 'active.json'), 'utf8')).slot).toBe(f.previous?.slot);
  });
});

it('rejects incompatible authorization before building or changing the active selection', async () => {
  const assertRelease = vi.fn(() => { throw Error('INCOMPATIBLE_AUTH'); });
  const f = await fixture(true, { assertRelease }); await f.controller.load(); mocks.select.mockClear();
  await expect(f.controller.install()).rejects.toThrow('INCOMPATIBLE_AUTH');
  expect(mocks.build).not.toHaveBeenCalled(); expect(mocks.select).not.toHaveBeenCalled();
  expect(f.controller.current()).toEqual(f.previous);
});
it('applies candidate admission before sealing or executing the candidate and retains rollback', async () => {
  const prepareCandidate = vi.fn(async () => { expect(mocks.create).not.toHaveBeenCalled(); });
  const f = await fixture(true, { prepareCandidate }); await f.controller.load();
  f.manager.restartForUpdateValidation.mockRejectedValueOnce(Error('candidate-start-failed'));
  await expect(f.controller.install()).rejects.toThrow('candidate-start-failed');
  expect(prepareCandidate).toHaveBeenCalledOnce(); expect(f.controller.current()).toEqual(f.previous);
  expect(f.manager.restartForUpdateValidation).toHaveBeenCalledTimes(2);
});
