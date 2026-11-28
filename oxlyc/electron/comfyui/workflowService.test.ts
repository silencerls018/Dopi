import { afterEach, describe, expect, it, vi } from 'vitest';
import { WorkflowServiceHealth } from './workflowService';

const probe = vi.hoisted(() => vi.fn());
vi.mock('./runtimeProcess', () => ({ probeRuntime: probe }));
afterEach(() => { vi.resetAllMocks(); });
const online = { version: 'fixture', argv: [] };

describe('shared workflow health checks', () => {
  it('coalesces node reads, while Run checks fresh reachability', async () => {
    probe.mockResolvedValue(online);
    const health = new WorkflowServiceHealth();
    expect(await Promise.all(Array.from({ length: 10 }, () => health.read('http://fixture')))).toEqual(Array(10).fill(online));
    await health.read('http://fixture'); expect(probe).toHaveBeenCalledTimes(1);
    probe.mockResolvedValue(null);
    expect(await health.read('http://fixture', true)).toBeNull(); expect(probe).toHaveBeenCalledTimes(2);
  });
  it('does not let a pre-stop response overwrite newer offline state', async () => {
    let finish!: (value: typeof online) => void;
    probe.mockImplementationOnce(() => new Promise(resolve => { finish = resolve; })).mockResolvedValue(null);
    const health = new WorkflowServiceHealth(), old = health.read('http://fixture');
    health.invalidate('http://fixture');
    expect(await health.read('http://fixture')).toBeNull();
    finish(online); await old;
    expect(await health.read('http://fixture')).toBeNull(); expect(probe).toHaveBeenCalledTimes(2);
  });
  it('limits retained addresses instead of growing with every environment', async () => {
    probe.mockResolvedValue(online); const health = new WorkflowServiceHealth();
    for (let index = 0; index < 40; index++) await health.read('http://fixture/' + index);
    await health.read('http://fixture/39'); expect(probe).toHaveBeenCalledTimes(40);
    await health.read('http://fixture/0'); expect(probe).toHaveBeenCalledTimes(41);
  });
});
