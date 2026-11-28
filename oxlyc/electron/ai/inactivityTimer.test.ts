import { afterEach, expect, it, vi } from 'vitest';
import { inactivityTimer } from './inactivityTimer';

afterEach(() => vi.useRealTimers());
it('allows a long active request, then times out only after progress stops', async () => {
  vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'performance'] });
  const expired = vi.fn(), timer = inactivityTimer(100, expired);
  for (let i = 0; i < 5; i++) {
    await vi.advanceTimersByTimeAsync(80); timer.progress();
  }
  expect(expired).not.toHaveBeenCalled(); // 400ms total exceeds the original 100ms cap.
  await vi.advanceTimersByTimeAsync(99); expect(expired).not.toHaveBeenCalled();
  await vi.advanceTimersByTimeAsync(1); expect(expired).toHaveBeenCalledTimes(1);
  timer.progress(); await vi.advanceTimersByTimeAsync(200); expect(expired).toHaveBeenCalledTimes(1);
});
it('clears pending expiry on completion and supports explicitly disabled expiry', async () => {
  vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'performance'] });
  const expired = vi.fn(), timer = inactivityTimer(100, expired), disabled = inactivityTimer(0, expired);
  timer.clear(); await vi.advanceTimersByTimeAsync(10_000);
  expect(expired).not.toHaveBeenCalled(); disabled.clear();
});
