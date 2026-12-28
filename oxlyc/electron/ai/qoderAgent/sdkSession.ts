import { stat } from 'node:fs/promises';
import type { Daemon, Options, Query, query } from '@qoder-ai/qoder-agent-sdk';
import { readNativeCliVersion } from '../nativeCliInstall';
import type { QoderAgentEntry, QoderQueryFactory } from './workerLaunch';

// Since CLI 1.1.81 the worker protocol is no longer available. Never probe
// compatibility by retrying an actual turn: that could repeat billable work.
export function usesQoderWorker(version: string): boolean {
  const [major, minor, patch = 0] = version.split(/[.+-]/).map(Number);
  return major < 1 || (major === 1 && (minor < 1 || (minor === 1 && patch <= 80)));
}

let cachedVersion: { key: string; pending: Promise<string> } | undefined;
async function legacyEntry(entry: QoderAgentEntry): Promise<boolean> {
  // These IDE entries explicitly point to the bundled worker .mjs, not the IDE version.
  if (entry.runtimeScript) return true;
  const file = await stat(entry.hostExe);
  const key = JSON.stringify([entry.hostExe, file.mtimeMs, file.size, file.ino]);
  if (cachedVersion?.key !== key) {
    const pending = readNativeCliVersion(entry, 'qoder', 8000);
    cachedVersion = { key, pending };
    void pending.catch(() => { if (cachedVersion?.pending === pending) cachedVersion = undefined; });
  }
  return usesQoderWorker(await cachedVersion.pending);
}

function sdk(): typeof import('@qoder-ai/qoder-agent-sdk') {
  // eslint-disable-next-line @typescript-eslint/no-require-imports -- do not initialize other providers on startup.
  return require('@qoder-ai/qoder-agent-sdk');
}

export async function startQoderDaemon(entry: QoderAgentEntry, options: Options): Promise<Daemon | undefined> {
  const signal = options.abortController?.signal;
  signal?.throwIfAborted();
  if (await legacyEntry(entry)) return;
  signal?.throwIfAborted();
  // Always bind a dedicated daemon. The SDK's process-wide default otherwise
  // silently reuses the first account, executable and proxy across later queries.
  const daemon = await sdk().startDaemon({
    auth: sdk().qodercliAuth(), pathToQoderCLIExecutable: entry.hostExe, launchMode: 'process',
    env: options.env, proxy: options.proxy, initializeTimeoutMs: 15_000,
  });
  if (signal?.aborted) {
    await daemon.stop();
    signal.throwIfAborted();
  }
  return daemon;
}

export function workerQuery(input: Parameters<typeof query>[0]): Query {
  // eslint-disable-next-line @typescript-eslint/no-require-imports -- load the old CLI adapter only when explicitly selected.
  const legacy: typeof import('qoder-sdk-legacy') = require('qoder-sdk-legacy');
  // Only the common session surface is used. Never pass transport objects
  // between the two versions, even when the public option names coincide.
  const options = { ...input.options, auth: legacy.qodercliAuth(), transport: legacy.ProcessTransport.default };
  return legacy.query({ prompt: input.prompt, options } as Parameters<typeof legacy.query>[0]) as unknown as Query;
}

export function daemonQuery(input: Parameters<typeof query>[0], daemon: Daemon): Query {
  const options: Options = { ...input.options, daemon };
  // Daemon-bound queries reject launch and auth overrides.
  for (const key of ['auth', 'env', 'proxy', 'transport', 'pathToQoderCLIExecutable', 'spawnQoderCLIProcess'] as const) delete options[key];
  return sdk().query({ ...input, options });
}

export async function openQoderSession(entry: QoderAgentEntry, input: Parameters<typeof query>[0], create?: QoderQueryFactory) {
  const daemon = create ? undefined : await startQoderDaemon(entry, input.options || {});
  const signal = input.options?.abortController?.signal;
  let stopping: Promise<void> | undefined;
  const stop = () => stopping ??= daemon?.stop() ?? Promise.resolve();
  const abort = () => { void stop().catch(() => {}); };
  try {
    signal?.throwIfAborted();
    const session = create ? create(input) : daemon ? daemonQuery(input, daemon) : workerQuery(input);
    if (daemon) signal?.addEventListener('abort', abort, { once: true });
    return { session, async close() {
      signal?.removeEventListener('abort', abort);
      try { await session.close(); } finally { await stop(); }
    } };
  } catch (error) {
    await stop();
    throw error;
  }
}
