import { describe, expect, it } from 'vitest';
import { runStatusProcess } from './statusProcess';

describe('status readers outside the Electron main thread', () => {
  it('keeps the event loop responsive and preserves concurrent reader results', async () => {
    let ticks = 0;
    const heartbeat = setInterval(() => ticks++, 10);
    try {
      const results = await Promise.all([1, 2].map(index => runStatusProcess(process.execPath,
        ['-e', `setTimeout(() => { console.log('状态-${index}'); console.error('diagnostic'); }, 150)`],
        { env: process.env, timeoutMs: 3000 })));
      expect(ticks).toBeGreaterThan(5);
      expect(results.map(result => result.stdout.trim())).toEqual(['状态-1', '状态-2']);
      expect(results.every(result => result.code === 0 && result.stderr.trim() === 'diagnostic')).toBe(true);
    } finally { clearInterval(heartbeat); }
  });
  it('returns launch failures and stops readers after their timeout', async () => {
    const missing = await runStatusProcess('C:/missing/oxlyc-status-reader.exe', [], { env: process.env, timeoutMs: 500 });
    expect(missing.code).toBe(-1); expect(missing.stderr).toContain('ENOENT');
    const timed = await runStatusProcess(process.execPath, ['-e', 'setInterval(() => {}, 1000)'], { env: process.env, timeoutMs: 100 });
    expect(timed).toMatchObject({ code: -1, stderr: 'Status reader timed out' });
  });
});
