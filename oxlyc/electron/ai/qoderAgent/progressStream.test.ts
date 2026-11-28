import { EventEmitter } from 'node:events';
import type { ServerResponse } from 'node:http';
import { afterEach, expect, it, vi } from 'vitest';
import { createProgressStream } from './progressStream';
afterEach(() => vi.useRealTimers());
it('heartbeats never reset model silence and disposal releases timers', async () => {
  vi.useFakeTimers();
  const write = vi.fn();
  const res = Object.assign(new EventEmitter(), { headersSent: true, destroyed: false, writableEnded: false, write });
  const progress = createProgressStream(res as unknown as ServerResponse, 'req', 'WorkBuddy');
  await vi.advanceTimersByTimeAsync(1000); progress.update('reasoning');
  await vi.advanceTimersByTimeAsync(310000);
  const last = JSON.parse(write.mock.calls.at(-1)![0].split('data: ')[1]);
  expect(last).toMatchObject({ phase: 'reasoning', firstProgressMs: 1000, modelIdleMs: 309000 });
  progress.update('responding'); progress.end();
  expect(JSON.parse(write.mock.calls.at(-1)![0].split('data: ')[1]).firstTextMs).toBe(311000);
  expect(vi.getTimerCount()).toBe(0);
  expect(res.listenerCount('close')).toBe(0);
});
