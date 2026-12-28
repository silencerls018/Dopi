import { afterEach, expect, it, vi } from 'vitest';
import { HermesRunSteering } from './runSteering';

afterEach(() => { vi.useRealTimers(); });

it.each(['ended', 'timeout', 'cancelled', 'rejected', 'mismatch', 'network'])(
  'never confirms or replays an unconfirmed Hermes message (%s)', async mode => {
    vi.useFakeTimers();
    let ack!: () => void;
    const controller = new AbortController();
    const emit = vi.fn(), accepted = vi.fn();
    const steerRun = vi.fn(async () => {
      if (mode === 'network') throw new Error('secret');
      if (mode === 'rejected') return { runId: 'run', accepted: false };
      if (mode === 'mismatch') return { runId: 'other', accepted: true };
      await new Promise<void>(resolve => { ack = resolve; });
      return { runId: 'run', accepted: true };
    });
    const handle = new HermesRunSteering('run', { steerRun }, controller.signal, emit, accepted);
    const pending = handle.send('补充', 'id');
    expect(handle.send('补充', 'id')).toBe(pending);
    if (mode === 'ended') handle.close('run');
    if (mode === 'timeout') await vi.advanceTimersByTimeAsync(10_000);
    if (mode === 'cancelled') controller.abort();
    const receipt = await pending;
    expect(receipt.ok).toBe(false);
    expect(receipt.error).not.toContain('secret');
    ack?.();
    await vi.advanceTimersByTimeAsync(1);
    expect(steerRun).toHaveBeenCalledTimes(1);
    expect(accepted).not.toHaveBeenCalled();
    expect(vi.getTimerCount()).toBe(0);
  });

it('allows a manual retry after refusal and deduplicates both in flight and confirmed IDs', async () => {
  const steerRun = vi.fn().mockResolvedValueOnce({ runId: 'run', accepted: false }).mockResolvedValue({ runId: 'run', accepted: true });
  const handle = new HermesRunSteering('run', { steerRun }, new AbortController().signal, vi.fn());
  await expect(handle.send('补充', 'retry')).resolves.toMatchObject({ ok: false });
  const retried = handle.send('补充', 'retry');
  expect(handle.send('补充', 'retry')).toBe(retried);
  await expect(retried).resolves.toEqual({ ok: true });
  await expect(handle.send('补充', 'retry')).resolves.toEqual({ ok: true });
  expect(steerRun).toHaveBeenCalledTimes(2);
});

it('uses the exact undelivered suffix, including equal message bodies, across SSE and status', async () => {
  const events = vi.fn(), accepted = vi.fn();
  const handle = new HermesRunSteering('A', { steerRun: async runId => ({ runId, accepted: true }) },
    new AbortController().signal, events, accepted);
  handle.close('B');
  for (const id of ['old', 'new']) await expect(handle.send('同一行\n第二行', id)).resolves.toEqual({ ok: true });
  handle.close('A');
  handle.close('A', '同一行\n第二行');
  handle.close('A', '同一行\n第二行');
  expect(accepted).toHaveBeenCalledTimes(2);
  expect(events.mock.calls.flat()).toEqual([
    { type: 'steer-ready', ready: true },
    { type: 'steer-ready', ready: false },
    { type: 'steer-pending', input: '同一行\n第二行', messageIds: ['new'] },
  ]);
});
