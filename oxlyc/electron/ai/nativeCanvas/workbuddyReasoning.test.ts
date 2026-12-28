import { describe, expect, it, vi } from 'vitest';
import { applyWorkBuddyReasoning } from './workbuddyReasoning';

const config = (levels: string[], currentValue = 'enabled') => ({ configOptions: [
  { id: 'model', currentValue: 'new-model' }, { id: 'thought_level', currentValue,
  options: [...levels.map(value => ({ value })), { value: 'enabled' }] }] });
describe('WorkBuddy per-session explicit reasoning', () => {
  it('rejects low for a high-only native model before the permissive ACP setter can silently accept it', async () => {
    const request = vi.fn();
    await expect(applyWorkBuddyReasoning({ request }, 's', 'low', config(['high']), new AbortController().signal)).rejects.toThrow('不支持');
    expect(request).not.toHaveBeenCalled();
  });
  it('applies an explicit effort on the existing native session and verifies the echoed capability', async () => {
    const request = vi.fn(async () => config(['low', 'high'], 'low'));
    await applyWorkBuddyReasoning({ request }, 's', 'low', config(['low', 'high'], 'high'), new AbortController().signal);
    expect(request).toHaveBeenCalledExactlyOnceWith('session/set_config_option', { sessionId: 's', configId: 'thought_level', value: 'low' });
  });
  it('refreshes capabilities after selecting a different model instead of using the restored model list', async () => {
    const request = vi.fn().mockResolvedValueOnce(config(['low', 'high'])).mockResolvedValueOnce(config(['low', 'high'], 'low'));
    await applyWorkBuddyReasoning({ request }, 's', 'low', config(['high']), new AbortController().signal, 'new-model');
    expect(request.mock.calls.map(call => call[1])).toEqual([{ sessionId: 's', configId: 'model', value: 'new-model' },
      { sessionId: 's', configId: 'thought_level', value: 'low' }]);
  });
  it('does not accept a successful setter that echoes a different effort or unknown capability', async () => {
    await expect(applyWorkBuddyReasoning({ request: async () => config(['low', 'high'], 'high') }, 's', 'low', config(['low', 'high']), new AbortController().signal))
      .rejects.toThrow('未应用');
  });
  it('stops before setting effort if the model switch was ignored', async () => {
    const request = vi.fn(async () => config(['low', 'high']));
    await expect(applyWorkBuddyReasoning({ request }, 's', 'low', config(['low']), new AbortController().signal, 'other-model'))
      .rejects.toThrow('未确认模型');
    expect(request).toHaveBeenCalledOnce();
  });
  it('does not set effort after cancellation during a model switch', async () => {
    const controller = new AbortController(), request = vi.fn(async () => { controller.abort(); return config(['low']); });
    await expect(applyWorkBuddyReasoning({ request }, 's', 'low', config(['high']), controller.signal, 'new-model')).rejects.toThrow();
    expect(request).toHaveBeenCalledOnce();
  });
});
