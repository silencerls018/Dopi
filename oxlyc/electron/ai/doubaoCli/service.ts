import { execFile } from 'node:child_process';
import path from 'node:path';
import { buildNativeAccountEnv } from '../nativeAccountNetwork';
import { discoverDoubaoCli } from './discovery';

export { discoverDoubaoCli };

export interface DoubaoCliStatus {
  installed: boolean;
  authenticated: boolean;
  message: string;
  path?: string;
}

export interface DoubaoCliModel {
  id: string;
  name: string;
  isDefault: boolean;
  efforts: string[];
  defaultEffort?: string;
}

interface Inspection {
  code: number | string | null;
  stdout: string;
  stderr: string;
}

function inspect(executable: string, args: string[], signal?: AbortSignal): Promise<Inspection> {
  return new Promise((resolve, reject) => {
    const child = execFile(executable, args, {
      encoding: 'utf8', cwd: path.dirname(executable), windowsHide: true,
      timeout: 30_000, maxBuffer: 1024 * 1024, signal, env: buildNativeAccountEnv('doubaocli'),
    }, (error, stdout, stderr) => {
      if (signal?.aborted) return reject(signal.reason || new Error('操作已取消'));
      resolve({ code: error ? error.code ?? null : 0, stdout, stderr });
    });
    child.stdin?.end();
  });
}

const loginRequired = '豆包 CLI 尚未登录。请在豆包 CLI 账号设置中打开登录窗口，扫码登录后重新检测。';

const signedOut = /login_required|未登录|登录状态已失效|not logged in/i;

export class DoubaoCliLoginRequired extends Error {
  constructor() { super(loginRequired); }
}

export async function probeDoubaoCli(options: { signal?: AbortSignal } = {}): Promise<DoubaoCliStatus> {
  const executable = await discoverDoubaoCli();
  if (!executable) return { installed: false, authenticated: false, message: '未找到官方豆包 CLI，请安装 @bytedance/doubao-cli。' };
  const { code, stdout, stderr } = await inspect(executable, ['auth', 'status', '--verify'], options.signal);
  const output = [stdout, stderr].join('\n').trim();
  const loggedOut = signedOut.test(output);
  const authenticated = code === 0 && Boolean(output) && !loggedOut
    && !/auth_unavailable|未验证|尚未进行在线验证|无法确认登录状态|无法在线复核/i.test(output);
  return {
    path: executable, installed: true, authenticated,
    message: authenticated ? '豆包 CLI 账号已通过在线验证。'
      : loggedOut ? loginRequired : '无法验证豆包 CLI 会话，请检查网络后重新检测账号。',
  };
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null;
}

export async function listDoubaoCliModels(options: { signal?: AbortSignal } = {}): Promise<DoubaoCliModel[]> {
  const executable = await discoverDoubaoCli();
  if (!executable) throw new Error('未找到官方豆包 CLI。');
  const { code, stdout, stderr } = await inspect(executable, ['model', 'list', '--json'], options.signal);
  if (code !== 0) {
    if (signedOut.test(stdout + stderr)) throw new DoubaoCliLoginRequired();
    throw new Error('无法读取豆包 CLI 模型列表，请检查网络和账号状态后重试。');
  }
  let payload: unknown;
  try { payload = JSON.parse(stdout); } catch { /* Report a malformed response below. */ }
  if (isRecord(payload) && payload.is_error && signedOut.test(stdout)) throw new DoubaoCliLoginRequired();
  const result = isRecord(payload) && !payload.is_error && payload.result;
  if (!isRecord(result) || result.type !== 'model_list' || !Array.isArray(result.models)) {
    throw new Error('豆包 CLI 返回了无法识别的模型列表。');
  }
  return result.models.flatMap((item: unknown) => {
    if (!isRecord(item) || typeof item.id !== 'string' || !item.id.trim()) return [];
    const efforts = Array.isArray(item.efforts) ? item.efforts.filter((v): v is string => typeof v === 'string') : [];
    return [{
      id: item.id, name: typeof item.name === 'string' && item.name.trim() ? item.name : item.id,
      isDefault: item.is_default === true, efforts,
      ...(typeof item.default_effort === 'string' ? { defaultEffort: item.default_effort } : {}),
    }];
  });
}
