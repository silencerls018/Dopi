import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawn, execFile } from 'node:child_process';
import type { RpcChild, RpcLaunch } from '../codexAgent/rpcClient';
import { nodeRuntimeEnvironment, resolveNodeRuntime } from '../../runtime/nodeRuntime';
import { buildNativeAccountEnv } from '../nativeAccountNetwork';
import { stopNativeCanvasProcess } from './processStop';
import { geminiAbortable, geminiConfig, geminiObject, geminiOptions, type GeminiFrame, type GeminiJson } from './geminiAcp';

export { geminiAbortable as miniMaxAbortable, geminiConfig as miniMaxConfig, geminiObject as miniMaxObject, geminiOptions as miniMaxOptions };
export type MiniMaxJson = GeminiJson;
export type MiniMaxFrame = GeminiFrame;
export type MiniMaxEntry = { executable: string; args: string[]; cliPath: string };
const file = (value: string) => { try { return fs.statSync(value).isFile(); } catch { return false; } };
const boundedText = (value: string) => { try { return fs.statSync(value).size <= 64 * 1024 ? fs.readFileSync(value, 'utf8') : ''; } catch { return ''; } };

/** Resolve the official agent CLI. mcode-tools and the Electron desktop executable are not agent entrypoints. */
export function resolveMiniMaxCanvasEntry(env: NodeJS.ProcessEnv = process.env, home = os.homedir()): MiniMaxEntry | null {
  const directories = (env.PATH || env.Path || '').split(path.delimiter).map(value => value.replace(/^"|"$/g, '')).filter(Boolean);
  const node = directories.filter(dir => path.isAbsolute(dir)).map(dir => path.join(dir, process.platform === 'win32' ? 'node.exe' : 'node')).find(file);
  const candidate = (cliPath: string, executable = node): MiniMaxEntry | null => {
    if (!file(cliPath)) return null;
    try {
      const manifest = JSON.parse(boundedText(path.join(path.dirname(cliPath), 'package.json')));
      if (manifest.name !== '@minimax-ai/code' || !manifest.bin?.mcode) return null;
      const declared = path.resolve(path.dirname(cliPath), manifest.bin.mcode);
      if (declared !== path.resolve(cliPath)) return null;
    } catch { return null; }
    // Prefer the runtime that installed the CLI's native SQLite addon. Only a validated
    // npm entry without a usable Node needs Dopi's integrity-checked runtime.
    return { executable: executable || resolveNodeRuntime(), args: [path.resolve(cliPath)], cliPath: path.resolve(cliPath) };
  };
  if (env.OXLYC_MINIMAX_CLI) return candidate(path.resolve(env.OXLYC_MINIMAX_CLI));
  const installRoots = [...new Set([env.MCODE_INSTALL_DIR, path.join(home, '.minimax-code'), ...directories].filter((v): v is string => !!v))];
  for (const root of installRoots) {
    const current = boundedText(path.join(root, 'current')).trim();
    if (/^[0-9A-Za-z][0-9A-Za-z._-]*$/.test(current)) {
      const release = path.join(root, 'releases', current);
      // The official Windows installer pins its own Node executable in this launcher.
      const launcher = boundedText(path.join(release, '.mcode-launcher.cmd'));
      const managedNode = boundedText(path.join(release, '.mcode-launcher.ps1'))
        .match(/^& '((?:''|[^'\r\n])+node\.exe)' \(Join-Path \$PSScriptRoot 'node_modules[\\/]@minimax-ai[\\/]code[\\/]cli\.js'\)/im)?.[1]?.replaceAll("''", "'")
        || launcher.match(/^"([^"\r\n]+node\.exe)"\s+"%~dp0node_modules[\\/]@minimax-ai[\\/]code[\\/]cli\.js"/im)?.[1]?.replaceAll('%%', '%');
      const result = candidate(path.join(release, 'node_modules', '@minimax-ai', 'code', 'cli.js'), managedNode && file(managedNode) ? managedNode : node);
      if (result) return result;
      // POSIX releases pin Node in the official launcher, including on a clean machine.
      const unixLauncher = path.join(release, '.mcode-launcher');
      const unix = candidate(path.join(release, 'lib', 'node_modules', '@minimax-ai', 'code', 'cli.js'), unixLauncher);
      if (process.platform !== 'win32' && unix && file(unixLauncher)) return { executable: unixLauncher, args: [], cliPath: unix.cliPath };
    }
    for (const relative of ['node_modules/@minimax-ai/code/cli.js', '../lib/node_modules/@minimax-ai/code/cli.js']) {
      const result = candidate(path.resolve(root, relative)); if (result) return result;
    }
    const command = path.join(root, process.platform === 'win32' ? 'mcode.exe' : 'mcode');
    if (file(command)) {
      if (process.platform !== 'win32') { const result = candidate(fs.realpathSync(command)); if (result) return result; }
      else return { executable: command, args: [], cliPath: command };
    }
  }
  const npm = env.APPDATA && candidate(path.join(env.APPDATA, 'npm/node_modules/@minimax-ai/code/cli.js'));
  return npm || null;
}

export function miniMaxEnvironment(env: NodeJS.ProcessEnv) {
  const clean = nodeRuntimeEnvironment(env);
  for (const key of Object.keys(clean)) if (/^(?:__MAVIS_(?:PARENT|RUNTIME)_|AGENT_?ARCHON_|MAVIS_ACCESS_TOKEN$|MCODE_AUTH_BROKER_)/i.test(key)) delete clean[key];
  return clean;
}

export async function startMiniMaxCanvasLogin(region: 'cn' | 'global' = 'cn') {
  const entry = resolveMiniMaxCanvasEntry();
  if (!entry) return { ok: false, error: '请先安装 MiniMax Code。' };
  const args = [...entry.args, 'login', '--region', region];
  return new Promise<{ ok: boolean; error?: string }>(resolve => {
    execFile(entry.executable, args, { windowsHide: true, timeout: 300_000, maxBuffer: 128 * 1024,
      env: miniMaxEnvironment(buildNativeAccountEnv('minimax')) }, error => {
      resolve(error ? { ok: false, error: 'MiniMax 网页登录未完成，请检查账号地区和网络后重试。' } : { ok: true });
    });
  });
}

export class MiniMaxLoginRequired extends Error {
  constructor() { super('MiniMax Code CLI 尚未登录，请在画布选择账号地区并点击「登录」。'); }
}

export function miniMaxError(value: unknown): Error {
  if (value instanceof MiniMaxLoginRequired) return value;
  const raw = value instanceof Error ? value.message : String(value);
  if (/auth(?:entication)? required|mcode login|not logged|unauthenticated/i.test(raw)) return new MiniMaxLoginRequired();
  return new Error(raw.replace(/Bearer\s+\S+/gi, 'Bearer [redacted]').replace(/((?:access_token|refresh_token|api_key|authorization)["\s:=]+)[^\s,}]+/gi, '$1[redacted]').slice(0, 2000));
}

/** Official mcode ACP JSONL. No Electron IPC, SDK exec wrapper or cloud API proxy. */
export class MiniMaxCanvasRpc {
  readonly child: RpcChild;
  stopped: Promise<void> = Promise.resolve();
  private closed = false;
  private sequence = 0;
  private buffer = '';
  private pending = new Map<number, { resolve(value: MiniMaxJson): void; reject(error: Error): void }>();
  onFrame?: (frame: MiniMaxFrame) => void;
  onError?: (error: Error) => void;
  constructor(entry: MiniMaxEntry, cwd: string, env: NodeJS.ProcessEnv, launch: RpcLaunch = spawn, systemPromptFile?: string) {
    const clean = miniMaxEnvironment(env);
    const args = [...entry.args, 'acp'];
    if (systemPromptFile) args.push('--append-system-prompt-file', systemPromptFile);
    this.child = launch(entry.executable, args, { cwd, env: clean, windowsHide: true,
      detached: process.platform !== 'win32', stdio: ['pipe', 'pipe', 'pipe'] }) as RpcChild;
    this.child.stdout.setEncoding('utf8');
    this.child.stderr.on('data', () => undefined);
    this.child.stdin.on('error', error => this.fail(error));
    this.child.on('error', error => this.fail(error));
    this.child.on('close', () => { if (!this.closed) this.fail(new Error('MiniMax Code CLI 提前退出，请检查官方 CLI 及原生 SQLite 依赖是否安装完整')); });
    this.child.stdout.on('data', (chunk: string) => {
      this.buffer += chunk; let end: number;
      while ((end = this.buffer.indexOf('\n')) >= 0) {
        const line = this.buffer.slice(0, end); this.buffer = this.buffer.slice(end + 1);
        if (line.length > 8 * 1024 * 1024) { this.fail(new Error('MiniMax Code ACP 数据帧过大')); return; }
        let frame: MiniMaxFrame; try { frame = JSON.parse(line) as MiniMaxFrame; } catch { continue; }
        if (!geminiObject(frame) || this.closed) continue;
        const waiting = !frame.method && typeof frame.id === 'number' ? this.pending.get(frame.id) : undefined;
        if (waiting) {
          this.pending.delete(frame.id as number);
          if (frame.error) waiting.reject(Object.assign(miniMaxError(frame.error.message || 'MiniMax Code 原生请求失败'), { code: frame.error.code }));
          else waiting.resolve(frame.result || {});
        } else this.onFrame?.(frame);
      }
      if (this.buffer.length > 8 * 1024 * 1024) this.fail(new Error('MiniMax Code ACP 数据帧过大'));
    });
  }
  private send(frame: MiniMaxFrame) {
    if (this.closed) throw new Error('MiniMax Code 连接已关闭');
    this.child.stdin.write(JSON.stringify({ jsonrpc: '2.0', ...frame }) + '\n');
  }
  request(method: string, params: MiniMaxJson): Promise<MiniMaxJson> {
    if (this.closed) return Promise.reject(new Error('MiniMax Code 连接已关闭'));
    const id = ++this.sequence;
    return new Promise((resolve, reject) => { this.pending.set(id, { resolve, reject }); try { this.send({ id, method, params }); } catch (error) { this.fail(error); } });
  }
  notify(method: string, params: MiniMaxJson) { if (!this.closed) this.send({ method, params }); }
  respond(id: string | number, result: MiniMaxJson) { if (!this.closed) this.send({ id, result }); }
  respondError(id: string | number, message: string) { if (!this.closed) this.send({ id, error: { code: -32601, message } }); }
  private fail(value: unknown) { if (!this.closed) { const error = miniMaxError(value); this.onError?.(error); this.close(error); } }
  close(error = new Error('MiniMax Code 请求已结束')) {
    if (this.closed) return; this.closed = true;
    for (const request of this.pending.values()) request.reject(error);
    this.pending.clear(); this.stopped = stopNativeCanvasProcess(this.child); void this.stopped.catch(() => undefined);
  }
}

export const initializeMiniMax = (rpc: MiniMaxCanvasRpc) => rpc.request('initialize', { protocolVersion: 1, clientCapabilities: {},
  clientInfo: { name: 'oxlyc-native-canvas', version: '1.0.0' } });
/** initialize is intentionally unauthenticated. This native assertion never opens login or requests inference. */
export const authenticateMiniMax = (rpc: MiniMaxCanvasRpc) => rpc.request('authenticate', { methodId: 'minimax-code-login' });
export function assertMiniMaxCapabilities(initialized: MiniMaxJson, restoring = false): MiniMaxJson {
  const caps = geminiObject(initialized.agentCapabilities) ? initialized.agentCapabilities : {};
  if (initialized.protocolVersion !== 1 || !geminiObject(caps.mcpCapabilities) || caps.mcpCapabilities.http !== true) throw new Error('此 MiniMax Code CLI 不支持所需 ACP HTTP 画布工具，请更新官方 CLI');
  if (restoring && caps.loadSession !== true && !(geminiObject(caps.sessionCapabilities) && geminiObject(caps.sessionCapabilities.resume))) throw new Error('此 MiniMax Code CLI 不支持恢复会话，原记录已保留');
  return caps;
}
