import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { runtimeEnvironment } from './runtimeProcess';

describe('ComfyUI child process environment', () => {
  it.each(['PATH', 'Path', 'path'])('retains inherited tools when Windows spells the key %s', key => {
    const inherited = { [key]: 'C:\\Git\\cmd;C:\\ffmpeg', PYTHONHOME: 'wrong Python', PYTHONPATH: 'foreign libs', PIP_TARGET: 'original environment', KEEP_ME: 'yes' };
    const env = runtimeEnvironment(path.resolve('owned'), path.resolve('selected/python.exe'), inherited);
    expect(Object.keys(env).filter(name => name.toLowerCase() === 'path')).toEqual(['PATH']);
    expect(env.PATH).toContain(inherited[key]); expect(env.PATH!.split(path.delimiter)[0]).toBe(path.resolve('selected'));
    expect(env.PYTHONHOME).toBeUndefined(); expect(env.PYTHONPATH).toBeUndefined(); expect(env.PIP_TARGET).toBeUndefined();
    expect(env.KEEP_ME).toBe('yes'); expect(inherited[key]).toBe('C:\\Git\\cmd;C:\\ffmpeg');
  });
});
