import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { discoverTraeDesktopEntry, discoverTraeDesktopInstallation, resolveTraeDesktopEntry, TraeDesktopDiscoveryError } from './traeDesktopDiscovery';

const roots: string[] = [];
const temporary = () => { const root = fs.mkdtempSync(path.join(os.tmpdir(), 'oxlyc-trae-discovery-')); roots.push(root); return root; };
afterEach(() => { for (const root of roots.splice(0)) fs.rmSync(root, { recursive: true, force: true }); });
function installation(root: string, appVersion = '3.4.18', productName = 'trae-cn') {
  const exePath = path.join(root, 'Trae CN.exe'), appRoot = path.join(root, 'resources', 'app');
  const chatModulePath = path.join(appRoot, 'node_modules', '@byted-icube', 'ai-modules-chat', 'dist', 'index.mjs');
  const wsModulePath = path.join(appRoot, 'node_modules', 'ws');
  fs.mkdirSync(path.dirname(chatModulePath), { recursive: true }); fs.mkdirSync(wsModulePath, { recursive: true });
  fs.writeFileSync(exePath, 'fixture executable: must never run');
  fs.writeFileSync(path.join(appRoot, 'package.json'), JSON.stringify({ name: 'Trae CN', version: '1.107.1' }));
  fs.writeFileSync(path.join(appRoot, 'product.json'), JSON.stringify({ applicationName: productName, dataFolderName: '.trae-cn', appVersion, version: '1.107.1' }));
  fs.writeFileSync(chatModulePath, 'throw new Error("Discovery must not import this module")');
  fs.writeFileSync(path.join(wsModulePath, 'index.js'), 'throw new Error("Discovery must not import this module")');
  fs.writeFileSync(path.join(wsModulePath, 'package.json'), JSON.stringify({ name: 'ws' }));
  return { exePath, appRoot, chatModulePath, wsModulePath, resourcesPath: path.join(root, 'resources'), version: appVersion };
}
const options = (root: string) => ({ platform: 'win32' as const, env: {}, home: root });

describe('TRAE CN personal desktop discovery', () => {
  it.each(['3.4.18', '3.4.44'])('finds supported appVersion %s rather than the VS Code version', version => {
    const root = temporary(), entry = installation(path.join(root, 'Programs', 'Trae CN'), version);
    expect(resolveTraeDesktopEntry({ ...options(root), env: { LOCALAPPDATA: root } })).toEqual(entry);
  });
  it('finds a custom-drive-equivalent installation from process/registry metadata without scanning drives', async () => {
    const root = temporary(), entry = installation(path.join(root, 'custom volume', 'apps', 'Trae CN'));
    const queryWindowsPaths = vi.fn(async () => [entry.exePath]);
    expect(await discoverTraeDesktopEntry({ ...options(root), queryWindowsPaths })).toEqual(entry);
    expect(queryWindowsPaths).toHaveBeenCalledOnce();
  });
  it('normalizes quoted registry display icons and install directories', () => {
    const root = temporary(), dir = path.join(root, 'custom.install', 'Trae CN 3.4.18'), entry = installation(dir);
    for (const candidate of [`"${entry.exePath}",0`, `"${path.join(dir, 'uninstall.ico')}",-1`, dir]) {
      expect(resolveTraeDesktopEntry({ ...options(root), candidates: [candidate] })).toEqual(entry);
    }
  });
  it.each(['3.4.28', '4.0.0'])('locates the official %s GUI independently of bridge compatibility', async version => {
    const root = temporary(), entry = installation(path.join(root, 'custom volume', 'TRAE CN'), version);
    fs.rmSync(entry.chatModulePath);
    const lookup = { ...options(root), queryWindowsPaths: async () => [entry.exePath] };
    expect(await discoverTraeDesktopInstallation(lookup)).toMatchObject({ exePath: entry.exePath, version });
    await expect(discoverTraeDesktopEntry(lookup)).rejects.toMatchObject({ code: 'unsupported-version', version });
  });
  it('honors an explicit executable override without running process/registry discovery or silently falling back', async () => {
    const root = temporary(), entry = installation(path.join(root, 'selected')), other = installation(path.join(root, 'other'));
    const queryWindowsPaths = vi.fn(async () => [other.exePath]);
    expect(await discoverTraeDesktopEntry({ ...options(root), env: { OXLYC_TRAE_DESKTOP_PATH: entry.exePath }, queryWindowsPaths })).toEqual(entry);
    expect(queryWindowsPaths).not.toHaveBeenCalled();
    expect(() => resolveTraeDesktopEntry({ ...options(root), env: { OXLYC_TRAE_DESKTOP_PATH: path.join(root, 'missing', 'Trae CN.exe') }, candidates: [other.exePath] }))
      .toThrow('不会改用其他客户端');
  });
  it('rejects global TRAE, enterprise CLI and renamed unrelated installations', async () => {
    const root = temporary(), foreign = installation(path.join(root, 'foreign'), '3.4.18', 'trae');
    expect(resolveTraeDesktopEntry({ ...options(root), candidates: [foreign.exePath] })).toBeNull();
    const lookup = { ...options(root), queryWindowsPaths: async () => [foreign.exePath] };
    expect(await discoverTraeDesktopInstallation(lookup)).toBeNull();
    fs.writeFileSync(path.join(root, 'traex.exe'), 'CLI fixture');
    expect(resolveTraeDesktopEntry({ ...options(root), candidates: [path.join(root, 'traex.exe')] })).toBeNull();
    fs.writeFileSync(path.join(foreign.appRoot, 'product.json'), JSON.stringify({ applicationName: 'trae-cn', appVersion: '3.4.18' }));
    expect(resolveTraeDesktopEntry({ ...options(root), candidates: [foreign.exePath] })).toBeNull();
    expect(await discoverTraeDesktopInstallation(lookup)).toBeNull();
  });
  it('reports an installed but unverified version, never downgrading to a stale supported installation', () => {
    const root = temporary(), newer = installation(path.join(root, 'current'), '3.4.19'), old = installation(path.join(root, 'old'));
    try {
      resolveTraeDesktopEntry({ ...options(root), candidates: [newer.exePath, old.exePath] });
      throw new Error('Expected version rejection');
    } catch (error) {
      expect(error).toBeInstanceOf(TraeDesktopDiscoveryError);
      expect(error).toMatchObject({ code: 'unsupported-version', installed: true, version: '3.4.19' });
    }
  });
  it('rejects incomplete modules without importing third-party code', () => {
    const root = temporary(), entry = installation(root);
    fs.rmSync(entry.chatModulePath);
    expect(() => resolveTraeDesktopEntry({ ...options(root), candidates: [entry.exePath] })).toThrow('缺少已验证');
  });
  it('falls back to standard locations when metadata probing fails and does not probe on other platforms', async () => {
    const root = temporary(), entry = installation(path.join(root, 'AppData', 'Local', 'Programs', 'Trae CN'));
    const queryWindowsPaths = vi.fn(async () => { throw new Error('Registry unavailable'); });
    expect(await discoverTraeDesktopEntry({ ...options(root), queryWindowsPaths })).toEqual(entry);
    expect(await discoverTraeDesktopEntry({ ...options(root), platform: 'darwin', queryWindowsPaths })).toBeNull();
    expect(queryWindowsPaths).toHaveBeenCalledOnce();
  });
});
