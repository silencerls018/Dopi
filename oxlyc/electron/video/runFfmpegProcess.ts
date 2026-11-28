import { spawn } from 'node:child_process'
import { ensureExecutable } from '../export/ensureExecutable'

export function runFfmpegProcess(
  ffmpegPath: string,
  args: string[],
  failure: (code: number | null, stderr: string) => Error,
  options: { signal?: AbortSignal; timeoutMs?: number; cwd?: string } = {},
): Promise<void> {
  return new Promise((resolve, reject) => {
    if (options.signal?.aborted) { reject(new Error('Cancelled')); return }
    ensureExecutable(ffmpegPath)
    const child = spawn(ffmpegPath, args, { windowsHide: true, cwd: options.cwd })
    let stopped = ''
    const stop = (reason: string) => { stopped = reason; child.kill() }
    const abort = () => stop('Cancelled')
    options.signal?.addEventListener('abort', abort, { once: true })
    const timer = options.timeoutMs ? setTimeout(() => stop('FFmpeg timed out'), options.timeoutMs) : undefined
    const cleanup = () => { clearTimeout(timer); options.signal?.removeEventListener('abort', abort) }
    let stderr = ''
    child.stderr?.on('data', (chunk) => { stderr = (stderr + String(chunk)).slice(-8000) })
    child.on('error', error => { cleanup(); reject(error) })
    child.on('close', (code) => {
      cleanup()
      if (stopped) reject(new Error(stopped))
      else if (code === 0) resolve()
      else reject(failure(code, stderr.trim().slice(-300) || '(无 stderr)'))
    })
  })
}
