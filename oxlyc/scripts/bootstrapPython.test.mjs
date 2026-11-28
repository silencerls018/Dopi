import { describe, expect, it } from 'vitest'
import { findPythonLauncher, pythonLauncherArgs } from './bootstrapPython.mjs'

function fakeSpawn(versions) {
  return (command, args) => {
    const key = `${command} ${args.slice(0, -2).join(' ')}`.trim()
    const version = versions[key]
    return version
      ? { status: 0, stdout: `${version}\n`, stderr: '' }
      : { status: 1, stdout: '', stderr: 'not found' }
  }
}

describe('bootstrap Python launcher detection', () => {
  it('uses the Windows py launcher directly without decoding sys.executable paths', () => {
    const launcher = findPythonLauncher({
      isWin: true,
      commandExists: (command) => command === 'py',
      spawn: fakeSpawn({ 'py -3.14': '3.14' }),
    })

    expect(launcher).toMatchObject({ command: 'py', args: ['-3.14'], version: '3.14' })
    expect(pythonLauncherArgs(launcher, ['-m', 'venv', '目录']))
      .toEqual(['-3.14', '-m', 'venv', '目录'])
  })

  it('falls back to uv-managed Python on Windows', () => {
    const launcher = findPythonLauncher({
      isWin: true,
      commandExists: (command) => command === 'uv',
      spawn: fakeSpawn({ 'uv run --no-project --python 3.14 python': '3.14' }),
    })

    expect(launcher).toMatchObject({ command: 'uv', version: '3.14' })
    expect(launcher.args).toEqual(['run', '--no-project', '--python', '3.14', 'python'])
  })

  it('preserves an explicit Unicode Python path without round-tripping through stdout', () => {
    const unicodePath = 'C:\\Users\\ZY宇辰\\Python314\\python.exe'
    const launcher = findPythonLauncher({
      isWin: true,
      env: { OXLYC_PYTHON: unicodePath },
      commandExists: () => false,
      spawn: fakeSpawn({ [unicodePath]: '3.14' }),
    })

    expect(launcher).toMatchObject({ command: unicodePath, args: [], version: '3.14' })
  })

  it.each(['3.10', '3.11', '3.12', '3.13', '3.15'])('rejects Python %s for the pinned runtime', version => {
    const launcher = findPythonLauncher({
      isWin: false,
      commandExists: (command) => command === 'python3',
      spawn: fakeSpawn({ python3: version }),
    })
    expect(launcher).toBeUndefined()
  })
  it('does not reuse an old explicit virtual environment for the new interpreter', () => {
    const launcher = findPythonLauncher({ isWin: true, env: { OXLYC_PYTHON: 'C:/old/python.exe' },
      commandExists: command => command === 'uv', spawn: fakeSpawn({ 'C:/old/python.exe': '3.12', 'uv run --no-project --python 3.14 python': '3.14' }) })
    expect(launcher).toMatchObject({ command: 'uv', version: '3.14' })
  })
})
