import os from 'node:os';
import type { AccountInfo, Daemon, ModelInfo, Options, Query } from '@qoder-ai/qoder-agent-sdk';
import { uiText } from '../../i18n/uiText';
import { startQoderDaemon, workerQuery } from './sdkSession';
import type { QoderAgentEntry, QoderQueryFactory } from './workerLaunch';

export type QoderCatalog = {
  loggedIn: boolean;
  message: string;
  models: ModelInfo[];
  account?: AccountInfo;
};

// Use the public RPC/exit code first. Never return CLI diagnostics, which may
// contain profile paths, account details or the authentication URL.
function failure(error: unknown, timedOut: boolean, account?: AccountInfo): QoderCatalog {
  const detail = error as { code?: string; exitCode?: number };
  const text = String(error);
  if (detail?.exitCode === 41 || /^(?:CLI_AUTH_FATAL|AUTH_REQUIRED|UNAUTHENTICATED|NOT_LOGGED_IN)$/i.test(detail?.code || '')
    || /not logged in|not signed in|authentication required|unauthenticated|auth_required|qodercli login|尚未登录/i.test(text)) {
    return { loggedIn: false, models: [], message: uiText('canvasAccountSignedOutQoder') };
  }
  const incompatible = detail?.exitCode === 42 || /sdk_worker_removed|exited with code 42|incompatible|unsupported protocol/i.test(text);
  const message = incompatible ? uiText('qoderIncompatible')
    : account ? uiText('qoderCatalogFailed')
    : timedOut || /timeout|timed out/i.test(text) ? uiText('qoderSignInCheckTimedOut')
    : uiText('qoderVerificationFailed');
  return { loggedIn: !!account, account, message, models: [] };
}

/** Verify identity separately from model availability, without submitting input. */
export async function queryQoderCatalog(entry: QoderAgentEntry, options: Options, controller: AbortController,
  create?: QoderQueryFactory): Promise<QoderCatalog> {
  let daemon: Daemon | undefined, session: Query | undefined, account: AccountInfo | undefined;
  let timer: NodeJS.Timeout | undefined;
  const expired = new Promise<never>((_, reject) => {
    timer = setTimeout(() => { controller.abort(); reject(new Error('timeout')); }, 30_000);
  });
  try {
    if (!create) daemon = await startQoderDaemon(entry, options);
    const read = async (): Promise<QoderCatalog> => {
      if (!daemon) session = (create || workerQuery)({ prompt: (async function* () {})(),
        options: { ...options, cwd: os.tmpdir(), controlRequestTimeoutMs: 25_000,
          systemPrompt: 'Native canvas model inventory. Do not submit inference.' } });
      const identity = daemon ? await daemon.accountInfo() : (await session!.initializationResult())?.account;
      if (identity?.userId || identity?.email || identity?.name) account = identity;
      const catalog = daemon ? await daemon.getModels({ fetchStrategy: 'live' })
        : await session!.getAvailableModels({ fetchStrategy: 'live' });
      const models = catalog.filter(model => model.isEnabled !== false && typeof model.value === 'string' && !!model.value.trim());
      const loggedIn = !!account || models.length > 0;
      return { loggedIn, models, account, message: models.length ? '' : uiText(loggedIn ? 'qoderNoModels' : 'qoderVerificationFailed') };
    };
    return await Promise.race([read(), expired]);
  } catch (error) {
    return failure(error, controller.signal.aborted, account);
  } finally {
    clearTimeout(timer);
    if (daemon) await daemon.stop().catch(() => {});
    if (session) await session.close().catch(() => {});
  }
}
