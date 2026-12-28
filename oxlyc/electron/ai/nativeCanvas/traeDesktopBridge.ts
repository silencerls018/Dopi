import { randomBytes } from 'node:crypto';
import { spawn } from 'node:child_process';
import { EventEmitter } from 'node:events';
import fs from 'node:fs';
import http from 'node:http';
import { createRequire } from 'node:module';
import os from 'node:os';
import path from 'node:path';
import { discoverTraeDesktopEntry, type TraeDesktopEntry } from './traeDesktopDiscovery';
import { traeDesktopExtensionSource, traeDesktopRendererSource } from './traeDesktopSource';

export type DesktopObject = Record<string, unknown>;
interface Socket extends EventEmitter { readyState: number; send(data: string): void; terminate(): void }
interface SocketServer extends EventEmitter { handleUpgrade(req: http.IncomingMessage, socket: unknown, head: Buffer, cb: (client: Socket) => void): void; close(): void }
export interface TraeDesktopBridge {
  entry: TraeDesktopEntry;
  cleanupConfirmed?: boolean;
  cleanupPendingAgentIds?: string[];
  request(target: 'renderer' | 'extension', method: string, params?: DesktopObject): Promise<DesktopObject>;
  onEvent?: (event: DesktopObject) => void;
  /** Revoke this turn's native agents/MCP registrations while retaining the owned window. */
  releaseTurn?(): Promise<void>;
  close(): Promise<void>;
}

/** A version checked local companion extension. Account credentials remain inside TRAE's own request client. */
export async function connectTraeDesktopBridge(workspace: string, signal: AbortSignal,
  options: { entry?: TraeDesktopEntry; userDataDir?: string; timeoutMs?: number } = {}): Promise<TraeDesktopBridge> {
  signal.throwIfAborted();
  const entry = options.entry || await discoverTraeDesktopEntry();
  if (!entry) throw new Error('未找到本机 TRAE CN，请安装并登录个人桌面版');
  const temp = fs.mkdtempSync(path.join(os.tmpdir(), 'oxlyc-trae-desktop-'));
  const token = randomBytes(32).toString('hex');
  const load = createRequire(path.join(entry.appRoot, 'package.json'));
  const Wss = (load(entry.wsModulePath) as { WebSocketServer: new (options: object) => SocketServer }).WebSocketServer;
  const wss = new Wss({ noServer: true, maxPayload: 8 * 1024 * 1024, perMessageDeflate: false });
  const server = http.createServer((_request, response) => response.writeHead(404).end());
  const sockets = new Map<string, Socket>();
  const readyRoles = new Set<string>();
  const pending = new Map<number, { target: string; resolve(value: DesktopObject): void; reject(error: Error): void; timer: NodeJS.Timeout }>();
  let serial = 0, closed = false, closing: Promise<void> | undefined, releasing: Promise<void> | undefined, readyResolve!: () => void, readyReject!: (error: Error) => void;
  const ready = new Promise<void>((resolve, reject) => { readyResolve = resolve; readyReject = reject; });
  void ready.catch(() => undefined);
  const fail = (error: Error) => { readyReject(error); for (const item of pending.values()) { clearTimeout(item.timer); item.reject(error); } pending.clear(); if (!closed) bridge.onEvent?.({ event: 'bridge_error', error: error.message }); };
  const request = (target: 'renderer' | 'extension', method: string, params: DesktopObject = {}, timeoutMs = options.timeoutMs ?? 60_000): Promise<DesktopObject> => {
    const socket = sockets.get(target);
    if (closed || closing || signal.aborted || socket?.readyState !== 1) return Promise.reject(new Error('TRAE CN 连接已关闭'));
    return new Promise((resolve, reject) => {
      const id = ++serial;
      const timer = setTimeout(() => { pending.delete(id); reject(new Error(`TRAE CN ${method} 响应超时`)); }, timeoutMs);
      pending.set(id, { target, resolve, reject, timer }); socket.send(JSON.stringify({ id, method, params }));
    });
  };
  const bridge: TraeDesktopBridge = {
    entry,
    request,
    async releaseTurn() {
      if (releasing) return releasing;
      bridge.cleanupConfirmed = false; bridge.cleanupPendingAgentIds = undefined;
      releasing = (async () => {
        const result = await request('renderer', 'releaseTurn', {}, 35_000);
        bridge.cleanupPendingAgentIds = Array.isArray(result.pendingAgentIds) ? result.pendingAgentIds.filter((id): id is string => typeof id === 'string' && /^[\w:-]{1,200}$/.test(id)) : undefined;
        const registration = await request('extension', 'releaseMcp', {}, 5000);
        bridge.cleanupConfirmed = result.released === true && registration.released === true;
      })();
      try { await releasing; } finally { releasing = undefined; }
    },
    async close() {
      if (closing) return closing;
      bridge.cleanupConfirmed = false;
      closing = (async () => {
        // Keep this authenticated renderer channel briefly alive to stop only its sessions and remove only its own temporary agents.
        const renderer = sockets.get('renderer');
        if (readyRoles.has('renderer') && renderer?.readyState === 1) {
          await new Promise<void>(resolve => {
            const id = ++serial, timer = setTimeout(() => { pending.delete(id); bridge.cleanupConfirmed = false; resolve(); }, 35_000);
            pending.set(id, { target: 'renderer', timer, resolve: result => { bridge.cleanupConfirmed = result.released === true;
              bridge.cleanupPendingAgentIds = Array.isArray(result.pendingAgentIds) ? result.pendingAgentIds.filter((id): id is string => typeof id === 'string' && /^[\w:-]{1,200}$/.test(id)) : undefined;
              resolve(); }, reject: () => { bridge.cleanupConfirmed = false; resolve(); } });
            try { renderer.send(JSON.stringify({ id, method: 'release', params: {} })); } catch { clearTimeout(timer); pending.delete(id); resolve(); }
          });
        }
        try { sockets.get('extension')?.send(JSON.stringify({ id: 0, method: 'close', params: {} })); } catch { /* disconnected */ }
        closed = true; signal.removeEventListener('abort', abort); fail(new Error('TRAE CN 连接已关闭'));
        for (const socket of sockets.values()) socket.terminate();
        sockets.clear(); wss.close(); server.closeAllConnections(); server.close();
        for (const name of ['extension.cjs', 'package.json']) { try { fs.unlinkSync(path.join(temp, name)); } catch { /* no recursive cleanup */ } }
        try { fs.rmdirSync(temp); } catch { /* bounded temporary residue */ }
      })();
      return closing;
    },
  };
  const abort = () => { fail(new Error('已停止')); void bridge.close(); };
  signal.addEventListener('abort', abort, { once: true });
  server.on('upgrade', (request, socket, head) => {
    const role = request.url === `/extension/${token}` ? 'extension' : request.url === `/renderer/${token}` ? 'renderer' : '';
    if (closed || signal.aborted || !role || sockets.has(role)) { socket.destroy(); return; }
    wss.handleUpgrade(request, socket, head, client => {
      sockets.set(role, client);
      client.on('error', () => fail(new Error('TRAE CN 本机连接异常')));
      client.on('close', () => { sockets.delete(role); readyRoles.delete(role); if (!closed) fail(new Error('TRAE CN 专用窗口已关闭')); });
      client.on('message', (bytes: Buffer, binary: boolean) => {
        if (binary || closed) return;
        try {
          const frame = JSON.parse(bytes.toString('utf8')) as DesktopObject;
          if (frame.ready === true) {
            if (frame.compatible !== true) {
              fail(new Error(frame.reason === 'login-unavailable' ? '此 TRAE CN 客户端无法读取登录状态，请检查版本并更新连接器'
                : role === 'extension' ? '此 TRAE CN 客户端缺少画布工具扩展接口，请检查版本并更新连接器'
                  : 'TRAE CN 内部会话接口不兼容，请更新连接器'));
              return;
            }
            readyRoles.add(role);
            if (readyRoles.has('renderer') && readyRoles.has('extension')) readyResolve();
            return;
          }
          if (frame.event && role === 'renderer') { bridge.onEvent?.(frame); return; }
          if (typeof frame.id !== 'number') return;
          const item = pending.get(frame.id); if (!item || item.target !== role) return;
          pending.delete(frame.id); clearTimeout(item.timer);
          if (typeof frame.error === 'string') item.reject(new Error(frame.error.slice(0, 500)));
          else item.resolve(frame.result && typeof frame.result === 'object' ? frame.result as DesktopObject : {});
        } catch { fail(new Error('TRAE CN 返回了无效本机协议消息')); }
      });
    });
  });
  try {
    await new Promise<void>((resolve, reject) => { server.once('error', reject); server.listen(0, '127.0.0.1', resolve); });
    if (closed || signal.aborted) { server.close(); throw new Error('已停止'); }
    signal.throwIfAborted();
    const address = server.address(); if (!address || typeof address === 'string') throw new Error('TRAE CN 本机连接端口不可用');
    const base = `ws://127.0.0.1:${address.port}`;
    const renderer = traeDesktopRendererSource(`${base}/renderer/${token}`, workspace, entry.version);
    fs.writeFileSync(path.join(temp, 'package.json'), JSON.stringify({ name: 'oxlyc-trae-desktop-bridge', publisher: 'oxlyc-local', version: '0.0.1',
      engines: { vscode: '^1.107.0' }, enabledApiProposals: ['icube'], activationEvents: ['onStartupFinished'], main: './extension.cjs' }), { mode: 0o600 });
    fs.writeFileSync(path.join(temp, 'extension.cjs'), traeDesktopExtensionSource(`${base}/extension/${token}`, entry.wsModulePath, renderer), { mode: 0o600 });
    const child = spawn(entry.exePath, ['--new-window', `--extensionDevelopmentPath=${temp}`, ...(options.userDataDir ? [`--user-data-dir=${options.userDataDir}`] : []), workspace],
      { windowsHide: true, stdio: 'ignore', detached: false });
    child.once('error', () => fail(new Error('无法启动 TRAE CN 专用窗口'))); child.unref();
    // A clean desktop profile can take over 45 seconds to activate onStartupFinished extensions.
    const deadline = setTimeout(() => fail(new Error('TRAE CN 专用连接启动超时，请确认桌面端已安装并允许本机扩展运行')), options.timeoutMs ?? 90_000);
    try { await ready; } finally { clearTimeout(deadline); }
    signal.throwIfAborted(); return bridge;
  } catch (error) { await bridge.close(); throw error; }
}
