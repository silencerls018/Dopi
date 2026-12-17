import fs from 'node:fs'
import path from 'node:path'
import { app, utilityProcess } from 'electron'
import { utilityWorkerEnvironment } from '../../runtime/nodeRuntime'
import { runFfmpegProcess } from '../../video/runFfmpegProcess'
import { audioSteps, type AudioAction, type AudioProgress } from '../../shared/audioCleanup'
import { ensureAudioModel } from './models'
import { withAudioModels } from './modelActivity'
import { pcmFormat, type WorkerInput } from './workerInput'

function audioRuntime() {
  const runtime = app.isPackaged ? path.join(process.resourcesPath,
    process.platform === 'win32' ? 'depth-video-tool/v1' : 'audio-runtime', 'node_modules/onnxruntime-node')
    : path.resolve(__dirname, '../../../node_modules', process.platform === 'darwin' ? 'onnxruntime-node-mac' : 'onnxruntime-node')
  if (!fs.existsSync(path.join(runtime, 'bin/napi-v6', process.platform, process.arch, 'onnxruntime_binding.node'))) {
    throw new Error('当前版本缺少本地音频处理组件，请安装适合此电脑的完整版本。')
  }
  return runtime
}

async function runWorker(options: WorkerInput, signal: AbortSignal, report: (percent: number) => void) {
  signal.throwIfAborted()
  const request = options.input + '.json'
  await fs.promises.writeFile(request, JSON.stringify(options))
  signal.throwIfAborted()
  const child = utilityProcess.fork(path.join(__dirname, 'audioWorker.js'), [request], {
    stdio: ['ignore', 'ignore', 'pipe'], serviceName: 'Dopi audio', env: utilityWorkerEnvironment(process.env),
  })
  let diagnostic = '', timeout = false
  const abort = () => { child.kill() }
  const timer = setTimeout(() => { timeout = true; abort() }, 10 * 60_000)
  signal.addEventListener('abort', abort, { once: true })
  child.on('message', percent => {
    if (typeof percent !== 'number' || percent < 0 || percent > 100) return
    timer.refresh()
    if (!signal.aborted) report(percent)
  })
  child.once('error', (_type, location) => { diagnostic = location })
  child.stderr?.on('data', chunk => { diagnostic = (diagnostic + String(chunk)).slice(-1500) })
  try {
    const code = await new Promise<number>(resolve => child.once('exit', resolve))
    signal.throwIfAborted()
    if (timeout) throw new Error('音频处理超时，请重试。')
    if (code !== 0) {
      console.warn('[audio-worker]', code, diagnostic)
      throw new Error(diagnostic.includes('ENOSPC') ? '磁盘空间不足，请清理后重试。' : '本地音频处理失败，请检查可用内存后重试。')
    }
  } finally {
    clearTimeout(timer)
    signal.removeEventListener('abort', abort)
  }
}

// The renderer and main process never hold a long recording in memory. Only
// the final WAV enters the project, even for the two-step voice action.
export function runCleanup(action: AudioAction, source: string, dir: string, ffmpeg: string,
  signal: AbortSignal, report: (value: AudioProgress) => void) {
  return withAudioModels(() => processSteps(action, source, dir, ffmpeg, signal, report))
}

async function processSteps(action: AudioAction, source: string, dir: string, ffmpeg: string,
  signal: AbortSignal, report: (value: AudioProgress) => void): Promise<string> {
  signal.throwIfAborted()
  const runtime = audioRuntime()
  const run = (args: string[]) => runFfmpegProcess(ffmpeg,
    ['-v', 'error', '-nostdin', '-y', ...args], (_code, detail) => new Error('音频转换失败 ' + detail),
    { signal, timeoutMs: 30 * 60_000 })
  const steps = audioSteps(action)
  const models = new Map<string, string>()
  for (const step of steps) {
    models.set(step, await ensureAudioModel(step, signal, percent => report({ phase: 'download', step, percent })))
  }
  let args = ['-i', source, '-map', '0:a:0', '-vn', '-sn', '-dn']
  let last = ''
  for (const step of steps) {
    signal.throwIfAborted()
    report({ phase: 'processing', step, percent: 0 })
    const { rate, channels } = pcmFormat(step)
    const pcm = ['-ar', String(rate), '-ac', String(channels), '-f', 'f32le']
    const input = path.join(dir, step + '-in.pcm'), output = path.join(dir, step + '-out.pcm')
    await run([...args, ...pcm, input])
    if (last) await fs.promises.unlink(last)
    await runWorker({ input, output, runtime, step, modelDir: models.get(step)! }, signal,
      percent => report({ phase: 'processing', step, percent }))
    await fs.promises.unlink(input)
    args = [...pcm, '-i', output]
    last = output
  }
  report({ phase: 'saving' })
  const file = path.join(dir, 'voice.wav')
  await run([...args, '-c:a', 'pcm_f32le', '-rf64', 'auto', file])
  return file
}
