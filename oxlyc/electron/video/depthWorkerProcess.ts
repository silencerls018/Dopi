import { utilityProcess } from 'electron'
import { utilityWorkerEnvironment } from '../runtime/nodeRuntime'

/** A Chromium-owned Node worker continues to work with RunAsNode fused off. */
export async function runDepthWorkerProcess(workerPath: string, requestPath: string): Promise<void> {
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
  if (code !== 0) throw new Error(`深度视频工具运行失败：${stderr.trim() || `退出码 ${code}`}`)
}
