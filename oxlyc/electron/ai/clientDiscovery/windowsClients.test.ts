import { describe, expect, it, vi } from 'vitest'
import { createWindowsDiscovery, localWindowsPath, windowsClientPaths } from './windowsClients'

describe('read-only Windows client discovery', () => {
  it('orders processes, App Paths, installation entries, icons and shortcuts and deduplicates case-insensitively', () => {
    const rows = [
      { kind: 'shortcut', path: 'F:\\我 的工具\\豆包\\Doubao.exe' },
      { kind: 'icon', name: '豆包', path: '"E:\\非默认 (二)\\豆包\\icon.ico",-3' },
      { kind: 'icon', name: 'Doubao', path: '"D:\\Running\\doubao.exe",0' },
      { kind: 'install', name: 'Qoder', path: 'E:\\Qoder' },
      { kind: 'registry', path: '"D:\\备用\\Doubao.exe"' },
      { kind: 'process', path: 'D:\\Running\\Doubao.exe' },
      { kind: 'install', name: 'Doubao', path: 'F:\\旧位置\\Application' },
    ]
    expect(windowsClientPaths(rows, 'doubao')).toEqual(['D:\\Running\\Doubao.exe', 'D:\\备用\\Doubao.exe',
      'F:\\旧位置\\Application', 'E:\\非默认 (二)\\豆包', 'F:\\我 的工具\\豆包\\Doubao.exe'])
    expect(windowsClientPaths(rows, 'qoder')).toEqual(['E:\\Qoder'])
    expect(windowsClientPaths(rows, 'trae')).toEqual([])
  })

  it('ignores commands, UNC shares, unrelated executables, nonlocal or malformed values', () => {
    const bad = ['..\\Doubao.exe', '\\\\server\\share\\Doubao.exe', '\\\\?\\E:\\Doubao.exe', '\\Doubao.exe',
      'D:folder\\Doubao.exe', 'C:\\a\0\\Doubao.exe', 'C:\\a\\b:stream\\Doubao.exe', '"C:\\Doubao.exe" --run']
    for (const value of bad) expect(localWindowsPath(value)).toBe(false)
    const rows = [...bad, '', 3, 'D:\\Other.exe', 'D:\\cmd.exe /c start Doubao.exe'].map(path => ({ kind: 'shortcut', path }))
    expect(windowsClientPaths([...rows, null, { kind: 'uninstall', path: 'C:\\Doubao.exe' }], 'doubao')).toEqual([])
    expect(windowsClientPaths({}, 'doubao')).toEqual([])
  })

  it('shares an in-flight query, bypasses cached results on refresh and clears stale paths after failure', async () => {
    const query = vi.fn().mockResolvedValueOnce([
      { kind: 'process', path: 'E:\\Qoder CN.exe' },
      { kind: 'shortcut', path: 'F:\\apps\\Trae CN.exe' },
    ]).mockRejectedValueOnce(new Error('PowerShell unavailable'))
      .mockResolvedValueOnce([{ kind: 'registry', path: 'D:\\Qoder.exe' }])
    const discover = createWindowsDiscovery(query)
    expect(await Promise.all([discover('qoder'), discover('traedesktop', true), discover('trae')]))
      .toEqual([['E:\\Qoder CN.exe'], ['F:\\apps\\Trae CN.exe'], []])
    expect(await discover('qoder')).toEqual(['E:\\Qoder CN.exe'])
    expect(query).toHaveBeenCalledOnce()
    expect(await discover('qoder', true)).toEqual([])
    expect(await discover('traedesktop')).toEqual([])
    expect(await discover('qoder', true)).toEqual(['D:\\Qoder.exe'])
    expect(query).toHaveBeenCalledTimes(3)
  })
})
