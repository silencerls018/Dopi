import { describe, it, expect } from 'vitest';
import { withProjectFolderMove, withProjectOperation, withProjectReset } from './projectResetGuard';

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

  it('lets a read finish, queues new readers during the switch and resolves their paths after the move', async () => {
    let directory = 'old', finishRead!: () => void, finishMove!: () => void, entered!: () => void;
    const moving = new Promise<void>(resolve => { entered = resolve; });
    const read = withProjectOperation('a', async () => {
      await new Promise<void>(resolve => { finishRead = resolve; });
      return directory;
    });
    const move = withProjectFolderMove('a', async () => {
      entered();
      await new Promise<void>(resolve => { finishMove = resolve; });
      directory = 'new';
    });
    await Promise.resolve();
    finishRead();
    await expect(read).resolves.toBe('old');
    await moving;
    const next = withProjectOperation('a', async () => directory);
    await expect(withProjectOperation('b', async () => 'independent')).resolves.toBe('independent');
    finishMove();
    await move;
    await expect(next).resolves.toBe('new');
  });

  it('releases waiting operations if switching the directory fails', async () => {
    const move = withProjectFolderMove('a', async () => { throw new Error('unavailable'); });
    const next = withProjectOperation('a', async () => 'old');
    await expect(move).rejects.toThrow('unavailable');
    await expect(next).resolves.toBe('old');
  });
});
