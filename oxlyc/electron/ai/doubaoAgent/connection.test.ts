import { expect, it, vi } from 'vitest';
import { ensureDoubaoConnection } from './connection';
import { DOUBAO_DESKTOP_CONNECT_LABEL } from '../../shared/canvasClientSetup';

const location = { executablePath: 'C:/Doubao.exe', dataDir: 'C:/User Data' };
it('reuses a verified connection without launching another process', async () => {
  const launch = vi.fn();
  await ensureDoubaoConnection(location, { check: async () => ({ available: true }), launch });
  expect(launch).not.toHaveBeenCalled();
});
it('waits for the connection after process creation', async () => {
  const check = vi.fn().mockResolvedValueOnce({ available: false }).mockResolvedValueOnce({ available: false }).mockResolvedValue({ available: true });
  const launch = vi.fn(), wait = vi.fn();
  await ensureDoubaoConnection(location, { check, launch, wait });
  expect(launch).toHaveBeenCalledExactlyOnceWith(location);
  expect(wait).toHaveBeenCalledOnce();
});
it('does not report success when a normal background instance ignores launch flags', async () => {
  let time = 0;
  const launch = vi.fn();
  await expect(ensureDoubaoConnection(location, { check: async () => ({ available: false }), launch,
    now: () => time, timeoutMs: 100, wait: async () => { time += 50; },
  })).rejects.toThrow(`从菜单或托盘完整退出后再点“${DOUBAO_DESKTOP_CONNECT_LABEL}”`);
  expect(launch).toHaveBeenCalledOnce();
});
it('rejects a port owned by a different application before launch', async () => {
  const launch = vi.fn();
  await expect(ensureDoubaoConnection(location, { check: async () => ({ available: false, identityMismatch: true }), launch })).rejects.toThrow('身份不匹配');
  expect(launch).not.toHaveBeenCalled();
});
it('allows a starting desktop to publish its page list, without a second launch', async () => {
  const check = vi.fn().mockResolvedValueOnce({ available: false })
    .mockResolvedValueOnce({ available: false, identityMismatch: true }).mockResolvedValue({ available: true });
  const launch = vi.fn(), wait = vi.fn();
  await ensureDoubaoConnection(location, { check, launch, wait });
  expect(launch).toHaveBeenCalledOnce();
  expect(wait).toHaveBeenCalledOnce();
});
it('never accepts an unidentified endpoint even after launching', async () => {
  let time = 0;
  const check = vi.fn().mockResolvedValueOnce({ available: false }).mockResolvedValue({ available: false, identityMismatch: true });
  await expect(ensureDoubaoConnection(location, { check, launch: vi.fn(), now: () => time,
    timeoutMs: 100, wait: async () => { time += 50; } })).rejects.toThrow('身份不匹配');
  expect(time).toBe(100);
});
