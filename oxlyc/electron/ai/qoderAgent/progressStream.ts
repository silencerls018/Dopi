import type { ServerResponse } from 'node:http';
import type { ProviderActivity } from '../../../hermes-embed/embed/provider-activity-types';

/** Opt-in local progress, separate from model content. A heartbeat proves only
 * that this bridge is reachable; it must never count as model progress. */
export function createProgressStream(res: ServerResponse, requestId: string, backend: string) {
  const startedAt = Date.now();
  let phase: ProviderActivity['phase'] = 'waiting';
  let lastProgressAt: number | undefined, firstProgressMs: number | undefined, firstTextMs: number | undefined;
  let emittedAt = 0;
  const snapshot = () => ({ requestId, backend, phase, elapsedMs: Date.now() - startedAt,
    firstProgressMs, firstTextMs, modelIdleMs: Date.now() - (lastProgressAt ?? startedAt),
    hasModelProgress: lastProgressAt !== undefined });
  const publish = () => {
    if (res.destroyed || res.writableEnded || !res.headersSent) return;
    emittedAt = Date.now();
    res.write(`event: oxlyc-progress\ndata: ${JSON.stringify(snapshot())}\n\n`);
  };
  const timer = setInterval(publish, 5000);
  timer.unref();
  const end = () => clearInterval(timer);
  res.once('close', end);
  publish();
  return {
    update(value: ProviderActivity['phase']) {
      const changed = phase !== value;
      phase = value;
      lastProgressAt = Date.now();
      firstProgressMs ??= lastProgressAt - startedAt;
      if (value === 'responding') firstTextMs ??= lastProgressAt - startedAt;
      if (changed || Date.now() - emittedAt >= 1000) publish();
    },
    end() { publish(); end(); res.removeListener('close', end); },
  };
}
