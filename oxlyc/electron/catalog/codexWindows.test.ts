import { describe, expect, it, vi } from 'vitest';
import { createWindowsCodexDiscovery, storeCodexPath } from './codexWindows';
import { discoverCodexBin, resolveCodexBin } from './codexCli';

const desktop = 'D:\\商店 应用\\Codex\\app\\resources\\codex.exe';
const cli = 'D:\\cli\\codex.exe';
const old = 'C:\\export\\codex.exe';
function fixture() {
  const versions = new Map([[old, '0.9.0-alpha.2'], [cli, '0.10.0-alpha.2'], [desktop, '0.10.0']]);
  const store = vi.fn(async (): Promise<string | undefined> => desktop);
  const version = vi.fn(async (bin: string) => versions.get(bin)!);
  const finder = createWindowsCodexDiscovery({ store, version, file: bin => versions.has(bin) });
  return { finder, store, version, versions };
}
describe('Windows Codex discovery', () => {
  it('accepts a registered installation on a relocated local volume and ignores malformed output', () => {
    expect(storeCodexPath('\uFEFFD:\\商店 应用\\Codex\r\n')).toBe(desktop);
    for (const root of ['\\\\host\\share', 'relative', 'C:\\one\nD:\\two', '']) expect(storeCodexPath(root)).toBeUndefined();
  });
  it('coalesces reads, deduplicates PATH, prefers stable at equal version, and rechecks on demand', async () => {
    const { finder, version, versions, store } = fixture();
    const bins = [old, cli, cli.toUpperCase()];
    expect(await Promise.all([finder.select(bins), finder.select(bins, true)])).toEqual([desktop, desktop]);
    expect(finder.peek()).toBe(desktop);
    expect(await finder.select(bins)).toBe(desktop);
    expect(store).toHaveBeenCalledOnce();
    expect(version).toHaveBeenCalledTimes(3);
    versions.set(cli, '0.11.0');
    expect(await finder.select(bins, true)).toBe(cli);
    expect(finder.peek()).toBe(cli);
    versions.delete(cli);
    expect(finder.peek()).toBeUndefined();
    expect(await finder.select(bins)).toBe(desktop);
  });
  it('checks the registered package even on a Store-only installation and does not run clients for passive detection', async () => {
    const { finder, version, versions } = fixture();
    expect(await finder.locateStore()).toBe(desktop);
    expect(await finder.select([])).toBe(desktop);
    expect(version).not.toHaveBeenCalled();
    versions.delete(desktop);
    expect(await finder.select([])).toBeUndefined();
  });
  it('tolerates unavailable Appx and broken version probes without overriding a working CLI', async () => {
    const { finder, store, version } = fixture();
    store.mockRejectedValueOnce(new Error('Appx disabled'));
    expect(await finder.select([old, cli])).toBe(cli);
    version.mockImplementation(async bin => {
      if (bin === desktop) throw new Error('timeout');
      return '1.2.0';
    });
    expect(await finder.select([cli], true)).toBe(cli);
  });
  it('retains explicit paths including a missing override instead of silently changing accounts', async () => {
    vi.stubEnv('CODEX_BIN', cli);
    try {
      expect(await discoverCodexBin(true)).toBe(cli);
      expect(resolveCodexBin()).toBe(cli);
    } finally { vi.unstubAllEnvs(); }
  });
});
