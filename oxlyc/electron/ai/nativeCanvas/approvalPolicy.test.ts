import { describe, expect, it, vi } from 'vitest';
import { createCanvasTaskApproval } from './approvalPolicy';

describe('canvas task approval policy', () => {
  it.each(['command', 'file'] as const)('denies active %s requests without disclosing executable arguments', async kind => {
    const notify = vi.fn(), approve = createCanvasTaskApproval(new AbortController().signal, notify);
    const request = { id: 'private-native-id', kind, description: 'private executable arguments' };
    expect(await approve(request)).toBe(false);
    expect(await approve({ ...request, id: 'retry' })).toBe(false);
    expect(notify).toHaveBeenCalledOnce();
    expect(notify.mock.calls[0][0].type).toBe('runtime-status');
    expect(JSON.stringify(notify.mock.calls)).not.toMatch(/private-native-id|private executable/);
  });
  it('denies a stopped task without sending an authorization notice', async () => {
    const controller = new AbortController(); controller.abort();
    const notify = vi.fn();
    expect(await createCanvasTaskApproval(controller.signal, notify)({ id: 'late', kind: 'command', description: '' })).toBe(false);
    expect(notify).not.toHaveBeenCalled();
  });
  it('lets cancellation win while sending the notice or before the returned promise settles', async () => {
    const controller = new AbortController();
    const approve = createCanvasTaskApproval(controller.signal, () => controller.abort());
    expect(await approve({ id: 'stop-from-notice', kind: 'file', description: '' })).toBe(false);
    const next = new AbortController(), pending = createCanvasTaskApproval(next.signal, vi.fn())({ id: 'microtask-stop', kind: 'command', description: '' });
    next.abort(); expect(await pending).toBe(false);
  });
});
