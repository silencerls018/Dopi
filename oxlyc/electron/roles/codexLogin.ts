import { mapPythonInvocation } from '../ai/hermes/portableRuntimeBinding';
import { execFile } from 'node:child_process';
import { buildCodexSpawnEnv, buildCodexSpawnInvocation, discoverCodexBin } from '../catalog/codexCli';
import path from 'node:path';
import { resolveManagedHermesLaunch } from '../ai/hermes/runtimeManager';
import { hermesRoot } from '../ai/hermes/hermesHome';
import { prepareHermesNetworkEnvironment } from '../ai/hermes/runtimeNetwork';
import { assertNativeTextCompatibility } from '../settings/nativeTextCompatibility';
import { uiText } from '../i18n/uiText';

const connected = new Set<string>();
type CodexLoginStatus = { ok: boolean; accountType?: 'chatgpt' | 'api-key'; error?: string };
let signInInFlight: Promise<CodexLoginStatus> | null = null;

/** Explicit user action only. The official CLI opens its browser flow and owns credentials. */
export function startCodexSignIn(): Promise<CodexLoginStatus> {
  if (signInInFlight) return signInInFlight;
  signInInFlight = (async () => {
    const bin = await discoverCodexBin();
    const current = await checkCodexLogin(bin);
    if (current.ok) return current;
    const invocation = buildCodexSpawnInvocation(bin, ['login']);
    const finished = await new Promise<boolean>(resolve => {
      execFile(invocation.command, invocation.args, {
        windowsHide: true, windowsVerbatimArguments: invocation.windowsVerbatimArguments,
        timeout: 180_000, maxBuffer: 64 * 1024, env: buildCodexSpawnEnv(),
      }, error => resolve(!error));
    });
    if (!finished) return { ok: false, error: 'Codex 登录未完成或已超时。请确认已安装 Codex，在桌面版中完成 ChatGPT 登录后重新检测。' };
    return checkCodexLogin(bin);
  })().finally(() => { signInInFlight = null; });
  return signInInFlight;
}

/** Invoked only for the user-selected codex-login runtime. Hermes owns token storage/refresh. */
export async function connectCodexLogin(): Promise<void> {
  assertNativeTextCompatibility();
  const root = hermesRoot();
  if (connected.has(root)) return;
  const status = await checkCodexLogin();
  assertNativeTextCompatibility();
  if (!status.ok) throw new Error(status.error);
  const launch = resolveManagedHermesLaunch();
  if (!launch || !/^python(?:\d+(?:\.\d+)*)?(?:\.exe)?$/i.test(path.basename(launch.command))) {
    throw new Error('当前 Hermes 启动方式不支持连接 Codex 登录，请使用应用的受管 Hermes 运行时。');
  }
  const code = [
    'from hermes_cli.auth_codex import _recover_codex_tokens_from_cli, resolve_codex_runtime_credentials',
    'from hermes_cli.auth_constants import AuthError',
    'try:',
    '    resolve_codex_runtime_credentials(refresh_if_expiring=False)',
    'except AuthError as error:',
    "    if error.code not in {'codex_auth_missing', 'codex_auth_missing_access_token', 'codex_auth_missing_refresh_token', 'codex_auth_invalid_shape'}: raise",
    "    if not _recover_codex_tokens_from_cli('oxlyc-user-selected-codex-login'): raise RuntimeError('Codex login unavailable')",
    "print('OXLYC_CODEX_CONNECTED')",
  ].join('\n');
  const env = await prepareHermesNetworkEnvironment(launch.command, {
    ...process.env, HERMES_HOME: root, PYTHONIOENCODING: 'utf-8',
    PYTHONPATH: [launch.pythonPathEntry, process.env.PYTHONPATH].filter(Boolean).join(path.delimiter),
  });
  const invocation = mapPythonInvocation(launch.command, ['-c', code], env);
  assertNativeTextCompatibility();
  await new Promise<void>((resolve, reject) => {
    execFile(invocation.command, invocation.args, {
      cwd: launch.cwd, windowsHide: true, timeout: 30_000, maxBuffer: 64 * 1024,
      env: invocation.env,
    }, (error, stdout) => {
      try { assertNativeTextCompatibility(); } catch (disabled) { reject(disabled); return; }
      if (error || !stdout.includes('OXLYC_CODEX_CONNECTED')) {
        reject(new Error('无法把 Codex 登录连接到 Hermes。请确认 Codex 使用 ChatGPT 登录，并更新受管 Hermes 后重试。'));
      } else { connected.add(root); resolve(); }
    });
  });
}

/** Read the CLI's public login status. Never read or return credentials. */
export async function checkCodexLogin(bin?: string): Promise<{ ok: boolean; accountType?: 'chatgpt' | 'api-key'; error?: string }> {
  const invocation = buildCodexSpawnInvocation(bin ?? await discoverCodexBin(), ['login', 'status']);
  return new Promise(resolve => {
    execFile(invocation.command, invocation.args, {
      windowsHide: true, windowsVerbatimArguments: invocation.windowsVerbatimArguments,
      timeout: 15_000, maxBuffer: 64 * 1024, env: buildCodexSpawnEnv(),
    }, (error, stdout, stderr) => {
      const status = `${stdout}\n${stderr}`;
      if (!error?.killed && /^\s*not logged in\.?\s*$/im.test(status)) resolve({ ok: false, error: uiText('canvasAccountSignedOutCodex') });
      else if (!error && /logged in using chatgpt/i.test(status)) resolve({ ok: true, accountType: 'chatgpt' });
      else if (!error && /api key/i.test(status)) resolve({ ok: false, accountType: 'api-key', error: '请先在 Codex 中使用 ChatGPT 账号登录。' });
      else resolve({ ok: false, error: '未检测到 Codex 的 ChatGPT 登录，请在 Codex 桌面版或 CLI 中完成登录后重试。' });
    });
  });
}
