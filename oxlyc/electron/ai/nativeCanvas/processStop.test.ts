import { describe, expect, it, vi } from 'vitest';
import { execFile, spawn } from 'node:child_process';
import { once } from 'node:events';
import type { RpcChild } from '../codexAgent/rpcClient';
import { stopNativeCanvasProcess } from './processStop';

function child() { return { pid: 424242, exitCode: null, signalCode: null, kill: vi.fn() } as unknown as RpcChild; }
describe('owned native canvas process cleanup', () => {
  it('terminates only the owned Windows tree with a hidden bounded helper', async () => {
    const execute = vi.fn((_file, _args, _options, callback) => { callback(null); }) as unknown as typeof execFile;
    const process = child(); await stopNativeCanvasProcess(process, { platform: 'win32', execute });
    expect(execute).toHaveBeenCalledWith(expect.stringMatching(/taskkill\.exe$/), ['/PID', '424242', '/T', '/F'],
      { windowsHide: true, timeout: 8000 }, expect.any(Function));
    expect(process.kill).not.toHaveBeenCalled();
  });
  it('does not act on a process that has already exited', async () => {
    const process = child(); Object.assign(process, { exitCode: 0 });
    const execute = vi.fn(); await stopNativeCanvasProcess(process, { platform: 'win32', execute: execute as unknown as typeof execFile });
    expect(execute).not.toHaveBeenCalled(); expect(process.kill).not.toHaveBeenCalled();
  });
  it('reports a failed tree cleanup instead of declaring full cancellation successful', async () => {
    const process = child();
    const execute = vi.fn((_file, _args, _options, callback) => { callback(new Error('failed')); }) as unknown as typeof execFile;
    await expect(stopNativeCanvasProcess(process, { platform: 'win32', execute })).rejects.toThrow('子进程已停止');
    expect(process.kill).toHaveBeenCalled();
  });
  it.skipIf(process.platform !== 'win32')('confirms the whole owned tree when taskkill fails, leaving a sibling running', async () => {
    const childCode = 'setTimeout(() => {}, 30000)';
    const root = spawn(process.execPath, ['-e', `const child = require('node:child_process').spawn(process.execPath, ['-e', ${JSON.stringify(childCode)}], {stdio:'ignore'}); console.log(child.pid)`],
      { stdio: 'pipe', windowsHide: true });
    const sibling = spawn(process.execPath, ['-e', childCode], { stdio: 'ignore', windowsHide: true });
    try {
      const [chunk] = await once(root.stdout, 'data');
      const descendant = Number(String(chunk).trim());
      expect(descendant).toBeGreaterThan(0);
      const execute = vi.fn((file, args, options, callback) => {
        if (/taskkill\.exe$/i.test(file)) callback(new Error('unsupported'));
        else execFile(file, args, options, callback);
      }) as unknown as typeof execFile;
      await stopNativeCanvasProcess(root, { execute });
      expect(() => process.kill(descendant, 0)).toThrow();
      expect(() => process.kill(root.pid!, 0)).toThrow();
      expect(() => process.kill(sibling.pid!, 0)).not.toThrow();
    } finally { root.kill(); sibling.kill(); }
  }, 15_000);
});
