import { spawn } from 'node:child_process'
import { promises as fs } from 'node:fs'
import path from 'node:path'
import { createInterface } from 'node:readline'
import { stripVTControlCharacters } from 'node:util'
import { uiText, type UiTextKey } from '../../i18n/uiText'
import { sanitizePortableRuntimeDiagnosticText } from './portable/diagnostics'
import { hermesAppRoot, prepareHermesDesktopPublication, type HermesRelease } from './runtimeDesktopRelease'
import { stopOwnedHermesProcess } from './runtimeProcess'

const steps = new Map<string, UiTextKey>([
  ['[dopi:hermes] dependencies', 'hermesDesktopDependencies'],
  ['[dopi:hermes] webapp', 'hermesDesktopWebapp'],
  ['[dopi:hermes] management', 'hermesDesktopManagement'],
])

// Keep a useful exception even if the other pipe is still draining Vite's
// bundle report. Only explicit progress markers should reach the settings UI.
export function desktopBuildLog(onProgress: (message: string) => void) {
  let cause = '', tail = ''
  const consume = (line: string) => {
    const text = stripVTControlCharacters(line).trim()
    const step = steps.get(text)
    if (step) { onProgress(uiText(step)); return }
    if (!text || /^(?:Progress: resolved |\. (?:preinstall|postinstall|prepare)\$ )/u.test(text)) return
    if (/\.\w+\s+[\d.,]+\s+[kMG]?B(?:\s+[│|]\s+gzip:.*)?$/iu.test(text)) return
    const safe = sanitizePortableRuntimeDiagnosticText(text).slice(0, 1500)
    if (!cause && /^(?:\w*Error(?: \[\w+\])?:|ERR_\w+|error (?:TS\d+|during build):)|\b(?:could not resolve|is not exported by)\b/iu.test(safe)) {
      cause = safe
    }
    tail = (tail + safe + '\n').slice(-6000)
  }
  const failure = (code: number | null) => {
    const details = tail.trim().split('\n').filter(line => line !== cause)
    return [cause, ...details].filter(Boolean).join('\n') || `exit ${code}`
  }
  return { consume, failure }
}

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
      const log = desktopBuildLog(onProgress)
      let settled = false
      const finish = (error?: Error) => { if (settled) return; settled = true; clearTimeout(timer); if (error) reject(error); else resolve() }
      const timer = setTimeout(() => {
        void stopOwnedHermesProcess(child).then(() => finish(new Error('Hermes 界面构建超时，旧后端和界面保持不变。')), error => finish(error))
      }, 15 * 60_000)
      for (const input of [child.stdout, child.stderr]) {
        createInterface({ input, crlfDelay: Infinity }).on('line', log.consume).on('error', finish)
      }
      child.once('error', finish)
      child.once('close', code => finish(code === 0 ? undefined : new Error(`Hermes 界面构建失败：${log.failure(code)}`)))
    })
    return await prepareHermesDesktopPublication(output, release, python)
  } catch (error) {
    await fs.rm(transaction, { recursive: true, force: true }).catch(() => undefined)
    throw error
  }
}
