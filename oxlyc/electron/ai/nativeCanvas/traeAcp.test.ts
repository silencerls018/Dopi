import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { EventEmitter } from 'node:events';
import { PassThrough } from 'node:stream';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { RpcChild, RpcLaunch } from '../codexAgent/rpcClient';
import { writePeFixture } from '../clientDiscovery/peFixtures';
import { inspectTraeCliExecutable } from './traeAcp';
import { TraeCanvasRpc, assertTraeCapabilities, initializeTrae, readTraeMetadata, resolveTraeCanvasEntry,
  safeTraeError, traeIsolationArgs, type TraeFrame } from './traeAcp';

const roots: string[] = [];
const temporary = () => { const root = fs.mkdtempSync(path.join(os.tmpdir(), 'oxlyc-trae-acp-test-')); roots.push(root); return root; };
afterEach(() => { for (const root of roots.splice(0)) fs.rmSync(root, { recursive: true, force: true }); });
function fixture(reply: (frame: TraeFrame) => TraeFrame | undefined) {
  const child = Object.assign(new EventEmitter(), { stdin: new PassThrough(), stdout: new PassThrough(), stderr: new PassThrough(),
    exitCode: null, signalCode: null, kill: vi.fn(() => { child.emit('close', 0); return true; }) }) as unknown as RpcChild;
  const requests: TraeFrame[] = []; let buffer = '';
  child.stdin.on('data', chunk => {
    buffer += chunk.toString(); let end: number;
    while ((end = buffer.indexOf('\n')) >= 0) {
      const frame = JSON.parse(buffer.slice(0, end)) as TraeFrame; buffer = buffer.slice(end + 1); requests.push(frame);
      const response = reply(frame); if (response) queueMicrotask(() => child.stdout.write(JSON.stringify({ jsonrpc: '2.0', ...response }) + '\n'));
    }
  });
  return { child, requests, launch: vi.fn(() => child) as unknown as RpcLaunch };
}
describe('official TRAE entry and read-only metadata', () => {
  it.runIf(process.platform === 'win32')('requires a console program and the correct name for a custom TRAE CLI path', () => {
    const dir = path.join(temporary(), '工具 目录');
    const file = writePeFixture(path.join(dir, 'traex.exe'));
    expect(inspectTraeCliExecutable(file)).toBe(fs.realpathSync(file));
    expect(inspectTraeCliExecutable(writePeFixture(path.join(dir, 'Trae CN.exe')))).toBeNull();
    expect(inspectTraeCliExecutable(writePeFixture(path.join(dir, 'traecli.exe'), 2))).toBeNull();
  });
  it('resolves the official Windows shim target with spaces, never SOLO desktop', () => {
    const root = temporary(), directory = path.join(root, 'Programs', 'TraeCLI', 'bin'); fs.mkdirSync(directory, { recursive: true });
    const binary = path.join(directory, 'traex.exe'); fs.writeFileSync(binary, 'fixture');
    expect(resolveTraeCanvasEntry({ LOCALAPPDATA: root, PATH: '' }, 'win32')).toEqual({ hostExe: fs.realpathSync(binary) });
    expect(resolveTraeCanvasEntry({ OXLYC_TRAE_CLI_PATH: path.join(directory, 'traecli.cmd'), PATH: '' }, 'win32')?.hostExe).toBe(fs.realpathSync(binary));
    const desktop = path.join(root, 'TRAE SOLO CN.exe'); fs.writeFileSync(desktop, 'fixture');
    expect(resolveTraeCanvasEntry({ OXLYC_TRAE_CLI_PATH: desktop, PATH: '' }, 'win32')).toBeNull();
  });
  it('refuses to mistake a started process or static catalog for login', async () => {
    const fake = fixture(frame => frame.id === undefined ? undefined : { id: frame.id,
      result: frame.method === 'account/read' ? { account: null, requiresOpenaiAuth: true } : {} });
    await expect(readTraeMetadata({ hostExe: 'fixture' }, temporary(), { launch: fake.launch })).rejects.toThrow('尚未登录');
    expect(fake.requests.map(frame => frame.method)).toEqual(['initialize', 'initialized', 'account/read']);
    expect(fake.child.kill).toHaveBeenCalledOnce();
  });
  it('reads paginated account metadata and disables literal MCP names without changing config', async () => {
    const fake = fixture(frame => {
      if (frame.id === undefined) return;
      const result = frame.method === 'account/read' ? { account: { type: 'trae' } }
        : frame.method === 'config/read' ? { config: { model: 'native-a', mcp_servers: { 'foo.bar': { command: 'never-run' }, 'quote"server': { url: 'not-read' } } } }
          : frame.method === 'model/list' ? { data: [{ model: frame.params?.cursor ? 'native-b' : 'native-a' }], nextCursor: frame.params?.cursor ? null : 'next-page' } : {};
      return { id: frame.id, result };
    });
    const result = await readTraeMetadata({ hostExe: 'fixture' }, temporary(), { launch: fake.launch });
    expect(result).toEqual({ models: [{ model: 'native-a' }, { model: 'native-b' }], defaultModel: 'native-a',
      configArgs: ['-c', 'mcp_servers."foo.bar".enabled=false', '-c', 'mcp_servers."quote\\"server".enabled=false'] });
    expect(fake.requests.every(frame => !/write|prompt|turn\/start|thread\/start/.test(frame.method || ''))).toBe(true);
    expect(vi.mocked(fake.launch).mock.calls[0][1]).toEqual([...traeIsolationArgs(), 'app-server', '--stdio']);
  });
  it('times out a hung metadata request and stops only its own process', async () => {
    const fake = fixture(() => undefined);
    await expect(readTraeMetadata({ hostExe: 'fixture' }, temporary(), { launch: fake.launch, timeoutMs: 20 })).rejects.toThrow('超时');
    expect(fake.child.kill).toHaveBeenCalledOnce();
  });
  it('cancels metadata before a delayed result can continue to account or model requests', async () => {
    const controller = new AbortController(), fake = fixture(() => undefined);
    const run = readTraeMetadata({ hostExe: 'fixture' }, temporary(), { launch: fake.launch, signal: controller.signal });
    const rejected = expect(run).rejects.toThrow('已停止'); controller.abort(new Error('已停止')); await rejected;
    fake.child.stdout.write(JSON.stringify({ id: 1, result: {} }) + '\n');
    expect(fake.requests.map(frame => frame.method)).toEqual(['initialize']);
  });
  it('preserves UTF-8 across split stdout chunks and redacts RPC errors', async () => {
    const fake = fixture(() => undefined), rpc = new TraeCanvasRpc('fixture', temporary(), [], {}, fake.launch);
    const pending = rpc.request('example', {}), bytes = Buffer.from(JSON.stringify({ id: 1, result: { text: '画布🪄' } }) + '\n');
    const split = bytes.indexOf(Buffer.from('画')) + 1;
    fake.child.stdout.write(bytes.subarray(0, split)); fake.child.stdout.write(bytes.subarray(split));
    expect(await pending).toEqual({ text: '画布🪄' }); rpc.close(); await rpc.stopped;
    expect(safeTraeError('token=secret Bearer abc').message).not.toMatch(/secret|abc/);
  });
});

// Explicitly opt-in; always use a new empty account home, never the user's credential files or a model prompt.
it.skipIf(!process.env.OXLYC_TRAE_AUDIT_BIN)('real official CLI accepts isolation flags and reports missing enterprise authentication', async () => {
  const binary = process.env.OXLYC_TRAE_AUDIT_BIN!, root = temporary(), accountHome = path.join(root, 'empty-home'); fs.mkdirSync(accountHome);
  const env = { ...process.env, TRAE_HOME: accountHome, TRAECLI_HOME: path.join(accountHome, 'cli') };
  delete env.TRAECLI_PERSONAL_ACCESS_TOKEN;
  delete env.TRAECLI_HOST;
  await expect(readTraeMetadata({ hostExe: binary }, root, { env, timeoutMs: 15000 })).rejects.toThrow('尚未登录');
  const rpc = new TraeCanvasRpc(binary, root, [...traeIsolationArgs(), '--permission-mode', 'default', 'acp', 'serve'], env);
  const timer = setTimeout(() => rpc.close(new Error('Live ACP timeout')), 15000);
  try {
    const initialized = await initializeTrae(rpc); assertTraeCapabilities(initialized, true);
    expect(initialized.agentInfo).toMatchObject({ name: 'traecli-acp' });
    await expect(rpc.request('session/new', { cwd: root, mcpServers: [] })).rejects.toThrow('尚未登录');
  } finally { clearTimeout(timer); rpc.close(); await rpc.stopped; }
}, 40000);
