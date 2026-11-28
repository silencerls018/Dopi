import { spawn } from 'node:child_process'
import { promises as fs } from 'node:fs'
import path from 'node:path'
import { stripVTControlCharacters } from 'node:util'
import { hermesAppRoot, prepareHermesDesktopPublication, type HermesRelease } from './runtimeDesktopRelease'
import { stopOwnedHermesProcess } from './runtimeProcess'

export async function prepareHermesDesktopUpdate(release: HermesRelease, python: string, onProgress: (message: string) => void) {
  if (!/^[a-f0-9]{40}$/.test(release.sha) || !/^\d+\.\d+\.\d+$/.test(release.version)) throw new Error('无效的 Hermes 界面发布版本。')
  const script = path.join(hermesAppRoot, 'scripts/build-hermes-capabilities.mjs')
  if (!await fs.stat(script).then(value => value.isFile(), () => false)) throw new Error('当前安装缺少 Hermes 界面构建工具，请先更新 Dopi；后端保持不变。')
  if (process.env.OXLYC_HERMES_DESKTOP_DIST) throw new Error('当前使用自定义 Hermes 界面目录，请恢复默认界面路径后更新。')
  const generated = path.join(hermesAppRoot, '.generated')
  await fs.mkdir(generated, { recursive: true })
  const transaction = await fs.mkdtemp(path.join(generated, '.hermes-update-'))
  const output = path.join(transaction, 'hermes-desktop'), request = path.join(transaction, 'request.json')
  try {
    await fs.writeFile(request, JSON.stringify({ ...release, python, output }))
    await new Promise<void>((resolve, reject) => {
      const env: NodeJS.ProcessEnv = { ...process.env, CI: '1', NO_COLOR: '1' }
      delete env.ELECTRON_RUN_AS_NODE
      const child = spawn(process.env.OXLYC_NODE_EXE || 'node', [script, '--candidate-request', request], {
        cwd: hermesAppRoot, env, windowsHide: true, stdio: ['ignore', 'pipe', 'pipe'],
      })
      let errorText = '', settled = false
      const finish = (error?: Error) => { if (settled) return; settled = true; clearTimeout(timer); if (error) reject(error); else resolve() }
      const timer = setTimeout(() => {
        void stopOwnedHermesProcess(child).then(() => finish(new Error('Hermes 界面构建超时，旧后端和界面保持不变。')), error => finish(error))
      }, 15 * 60_000)
      const consume = (data: Buffer) => {
        const text = data.toString('utf8'); errorText = (errorText + text).slice(-8000)
        const last = text.trim().split(/\r?\n/).at(-1)
        if (last) onProgress(stripVTControlCharacters(last))
      }
      child.stdout.on('data', consume); child.stderr.on('data', consume)
      child.once('error', finish)
      child.once('close', code => finish(code === 0 ? undefined : new Error(`Hermes 界面构建失败：${errorText || `exit ${code}`}`)))
    })
    return await prepareHermesDesktopPublication(output, release, python)
  } catch (error) {
    await fs.rm(transaction, { recursive: true, force: true }).catch(() => undefined)
    throw error
  }
}
