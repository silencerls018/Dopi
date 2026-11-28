import { describe, it, expect } from 'vitest';
import { withProjectOperation, withProjectReset } from './projectResetGuard';

describe('project reset exclusion', () => {
  it('drains accepted writes, rejects new writes and leaves another project usable', async () => {
    let release!: () => void;
    const order: string[] = [];
    const pending = withProjectOperation('a', async () => { await new Promise<void>(resolve => { release = resolve; }); order.push('write'); });
    await Promise.resolve();
    const reset = withProjectReset('a', async () => { order.push('reset'); });
    await expect(withProjectOperation('a', async () => {})).rejects.toThrow('清空');
    await expect(withProjectOperation('b', async () => 1)).resolves.toBe(1);
    release(); await pending; await reset;
    expect(order).toEqual(['write', 'reset']);
    await expect(withProjectOperation('a', async () => 2)).resolves.toBe(2);
  });
});
