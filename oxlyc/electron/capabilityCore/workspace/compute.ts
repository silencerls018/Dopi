import { Worker } from 'node:worker_threads'
import path from 'node:path'
import { z } from 'zod'

const computed = z.object({ result: z.unknown().optional(), files: z.record(z.string()).optional() }).strict()

export async function runWorkspaceCode(code: string, files: Record<string,string>, signal: AbortSignal,
  entry = path.join(__dirname, 'computeWorker.js')) {
  signal.throwIfAborted()
  const worker = new Worker(entry, { workerData: { code, files }, env: {}, execArgv: [],
    resourceLimits: { maxOldGenerationSizeMb: 128, stackSizeMb: 4 } })
  let stop: (() => void) | undefined
  let timer: NodeJS.Timeout | undefined
  try {
    const json = await new Promise<string>((resolve, reject) => {
      stop = () => reject(new Error('计算已取消。'))
      signal.addEventListener('abort', stop, { once:true })
      timer = setTimeout(() => reject(new Error('计算超时，请减少数据量或检查循环。')), 6000)
      worker.once('error', () => reject(new Error('隔离计算进程启动失败或资源不足。')))
      worker.once('exit', () => reject(new Error('隔离计算提前结束。')))
      worker.once('message', reply => reply.error ? reject(new Error('计算失败，' + reply.error)) : resolve(reply.json))
    })
    signal.throwIfAborted()
    const output = computed.parse(JSON.parse(json))
    if (output.result === undefined && !output.files) throw new Error('未返回计算结果。')
    if (output.result !== undefined && JSON.stringify(output.result).length > 24000) throw new Error('请将长结果写入 files，再分页读取。')
    return output
  } finally {
    if (stop) signal.removeEventListener('abort', stop)
    clearTimeout(timer)
    await worker.terminate()
  }
}
