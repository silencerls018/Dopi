import { win32 as path } from 'node:path';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { discoverDoubaoLocation, validateDoubaoExecutable } from './runtime';

const windows = vi.hoisted(() => ({
  manual: vi.fn(() => ''), discover: vi.fn<() => Promise<string[]>>(), supported: vi.fn(() => true),
  files: new Map<string, number>(), signature: vi.fn(), serial: 0,
}));
vi.mock('electron', () => ({ app: {} }));
vi.mock('../../shared/canvasClientSetup', () => ({ supportsDoubaoDesktop: windows.supported }));
vi.mock('../clientDiscovery/clientPaths', () => ({ readClientPath: windows.manual }));
vi.mock('../clientDiscovery/windowsClients', async original => ({
  ...await original<typeof import('../clientDiscovery/windowsClients')>(), discoverWindowsClientPaths: windows.discover,
}));
vi.mock('node:child_process', () => ({ execFile: windows.signature }));
vi.mock('node:fs/promises', () => ({
  realpath: async (file: string) => {
    if (!windows.files.has(file)) throw new Error('missing');
    return file;
  },
  stat: async (file: string) => {
    if (!windows.files.has(file)) throw new Error('missing');
    return { isFile: () => true, ino: windows.files.get(file), size: 1024 };
  },
}));

const local = 'C:\\测试 用户\\AppData\\Local';
const dataDir = path.join(local, 'Doubao', 'User Data');
const publisher = '北京春田知韵科技有限公司';
const custom = "F:\\用户程序\\My Tool's [中文] & 1";
function add(file: string) {
  windows.files.set(file, ++windows.serial);
  return file;
}
function desktop(root: string) {
  const dir = path.join(root, 'Application', 'app');
  add(path.join(dir, 'Doubao.dll'));
  add(path.join(dir, 'resources.pak'));
  return add(path.join(dir, 'Doubao.exe'));
}
type Reply = (error: Error | null, stdout: string) => void;
beforeEach(() => {
  vi.stubEnv('LOCALAPPDATA', local);
  windows.files.clear();
  windows.manual.mockReset().mockReturnValue('');
  windows.supported.mockReset().mockReturnValue(true);
  windows.discover.mockReset().mockResolvedValue([]);
  windows.signature.mockReset().mockImplementation((_shell, _args, _options, reply: Reply) => reply(null, publisher));
});
afterEach(() => vi.unstubAllEnvs());

it('prefers a selected installation, preserves the profile, then follows Windows after reset or removal', async () => {
  const fallback = desktop(path.join(local, 'Doubao'));
  const running = desktop('D:\\已运行\\豆包');
  const selected = desktop(custom);
  windows.discover.mockResolvedValue([running, fallback]);
  windows.manual.mockReturnValue(selected);
  expect(await discoverDoubaoLocation()).toEqual({ executablePath: selected, dataDir });
  expect(windows.discover).not.toHaveBeenCalled();
  const [shell, args, options] = windows.signature.mock.calls[0];
  expect(shell).toMatch(/powershell\.exe$/i);
  expect(args.join(' ')).not.toContain(selected);
  expect(options).toMatchObject({ windowsHide: true, env: { DOPI_DOUBAO_EXE: selected } });
  windows.manual.mockReturnValue('');
  expect(await discoverDoubaoLocation(true)).toEqual({ executablePath: running, dataDir });
  expect(windows.discover).toHaveBeenCalledWith('doubao', true);
  windows.manual.mockReturnValue(selected);
  windows.files.delete(selected);
  expect(await discoverDoubaoLocation()).toEqual({ executablePath: running, dataDir });
  windows.files.delete(running);
  windows.discover.mockRejectedValue(new Error('Windows metadata disabled'));
  expect(await discoverDoubaoLocation()).toEqual({ executablePath: fallback, dataDir });
});

it('maps the launcher and installation directory to the signed desktop, sharing checks across calls', async () => {
  const root = 'E:\\非默认\\工具';
  const launcher = add(path.join(root, 'Application', 'Doubao.exe'));
  const actual = desktop(root);
  windows.discover.mockResolvedValue([root]);
  const [first, second] = await Promise.all([discoverDoubaoLocation(), validateDoubaoExecutable(launcher)]);
  expect(first).toEqual({ executablePath: actual, dataDir });
  expect(second).toBe(actual);
  expect(windows.signature).toHaveBeenCalledOnce();
  expect(windows.signature.mock.calls[0][2].env.DOPI_DOUBAO_EXE).toBe(actual);
  add(actual);
  windows.signature.mockImplementationOnce((_shell, _args, _options, reply: Reply) => reply(null, 'Different signer'));
  expect(await discoverDoubaoLocation()).toBeNull();
  expect(windows.signature).toHaveBeenCalledTimes(2);
});

it('skips CLI namesakes, untrusted copies, and inaccessible installations without executing them', async () => {
  const cli = add('D:\\CLI\\Doubao.exe');
  const other = add('D:\\CLI\\other.exe');
  const fake = desktop('F:\\not signed');
  const valid = desktop(custom);
  expect(await validateDoubaoExecutable(cli)).toBeNull();
  expect(await validateDoubaoExecutable(other)).toBeNull();
  expect(await validateDoubaoExecutable('\\\\remote\\files\\Doubao.exe')).toBeNull();
  expect(windows.signature).not.toHaveBeenCalled();
  windows.signature.mockImplementationOnce((_shell, _args, _options, reply: Reply) => reply(new Error('untrusted'), ''));
  windows.discover.mockResolvedValue([cli, fake, fake, valid]);
  expect(await discoverDoubaoLocation()).toEqual({ executablePath: valid, dataDir });
  expect(windows.signature).toHaveBeenCalledTimes(2);
});

it('does not assume that another installation drive contains the current user profile', async () => {
  windows.manual.mockReturnValue(desktop(custom));
  vi.stubEnv('LOCALAPPDATA', undefined);
  expect(await discoverDoubaoLocation()).toBeNull();
  vi.stubEnv('LOCALAPPDATA', local);
  windows.supported.mockReturnValue(false);
  expect(await discoverDoubaoLocation()).toBeNull();
  expect(windows.signature).not.toHaveBeenCalled();
  expect(windows.discover).not.toHaveBeenCalled();
});
