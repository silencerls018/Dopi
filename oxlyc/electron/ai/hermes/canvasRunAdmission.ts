import { setTimeout as delay } from 'node:timers/promises';
import { HermesClientError } from './types';

// ensureCanvasAssistantProfile provisions this name. Health and tool discovery can answer before
// the multiplexer's 30-second filesystem watcher has attached an authority for the new profile.
export function isCanvasProfileUrl(baseUrl: string) {
  return /^\/p\/canvas-[a-f0-9]{20}$/.test(new URL(baseUrl).pathname);
}

export class CanvasProfileAdmissionRefused extends HermesClientError {
  constructor() { super('http', 'profile_mismatch', 409); }
}

/** Hermes store_error_response returns only this error envelope and has dropped the run reservation. */
export function refusedCanvasRun(body: unknown): boolean {
  if (!body || typeof body !== 'object' || Object.keys(body).length !== 1 || !('error' in body)) return false;
  const error = body.error;
  return !!error && typeof error === 'object' && 'code' in error && error.code === 'profile_mismatch'
    && !('run_id' in error) && !('runId' in error);
}

export async function submitHermesRun<T>(submit: () => Promise<T>, signal?: AbortSignal): Promise<T> {
  const deadline = Date.now() + 40_000;
  const delays = [1_000, 2_000, 4_000, 8_000, 8_000, 8_000, 8_000];
  for (let attempt = 0; ; attempt++) {
    signal?.throwIfAborted();
    try { return await submit(); }
    catch (error) {
      if (!(error instanceof CanvasProfileAdmissionRefused)) throw error;
      const waitMs = delays[attempt];
      if (!waitMs || Date.now() + waitMs > deadline) {
        throw new HermesClientError('http', 'Hermes 尚未能接管当前画布的助手配置，请稍后重试。', 409);
      }
      await delay(waitMs, undefined, { signal });
    }
  }
}
