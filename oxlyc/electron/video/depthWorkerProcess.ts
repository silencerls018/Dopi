import { utilityProcess } from 'electron'
import { stripVTControlCharacters } from 'node:util'
import { utilityWorkerEnvironment } from '../runtime/nodeRuntime'

/** A Chromium-owned Node worker continues to work with RunAsNode fused off. */
export async function runDepthWorkerProcess(workerPath: string, requestPath: string, inputSize?: number): Promise<void> {
  const child = utilityProcess.fork(workerPath, [requestPath], {
    stdio: ['ignore', 'ignore', 'pipe'], serviceName: 'Dopi depth video',
    env: utilityWorkerEnvironment(process.env),
  })
  let stderr = ''
  child.once('error', (_type, location) => { stderr = (stderr + `\n${location}`).slice(-32_768) })
  const stream = child.stderr!
  stream.on('data', chunk => { stderr = (stderr + String(chunk)).slice(-32_768) })
  const drained = new Promise<void>(resolve => {
    stream.once('end', resolve); stream.once('close', resolve); stream.once('error', resolve)
  })
  const code = await new Promise<number>(resolve => child.once('exit', resolve))
  await drained
  if (code === 0) return
  const diagnostic = stripVTControlCharacters(stderr).trim()
  const deviceError = diagnostic.match(/(?:0x)?(887a000[567])/iu)
  if (deviceError) {
    const retry = inputSize && inputSize > 392 ? '可将推理尺寸调到 392 后重试。' : '请等显卡恢复后重试。'
    throw new Error(`显卡在生成深度视频时中断（0x${deviceError[1].toUpperCase()}）。${retry}`)
  }
  throw new Error(`深度视频工具运行失败：${diagnostic || `退出码 ${code}`}`)
}
