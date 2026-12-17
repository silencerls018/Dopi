import fs from 'node:fs'
import os from 'node:os'
import { createRequire } from 'node:module'
import { lowerDepthProcessPriority } from '../../video/depthVideoScheduling'
import { denoise } from './deepFilter'
import { runMdx } from './mdx'
import type { CleanupContext } from './signalContext'
import { pcmFormat, type WorkerInput } from './workerInput'

async function run({ input, output, step, modelDir, runtime }: WorkerInput) {
  lowerDepthProcessPriority()
  const ort = createRequire(__filename)(runtime) as typeof import('onnxruntime-node')
  const { channels } = pcmFormat(step)
  const bytesPerFrame = channels * Float32Array.BYTES_PER_ELEMENT
  const size = fs.statSync(input).size
  const frames = size / bytesPerFrame
  if (!size || !Number.isSafeInteger(frames)) throw new Error('Invalid audio data')
  const source = fs.openSync(input, 'r')
  const dest = fs.openSync(output, 'wx')
  let bytes = 0
  const processAudio = (ctx: CleanupContext) => step === 'noise' ? denoise(ctx) : runMdx(ctx, step)
  try {
    await processAudio({
      ort, modelDir, frames,
      sessionOptions: {
        executionProviders: ['cpu'], executionMode: 'sequential',
        intraOpNumThreads: Math.max(1, Math.min(4, os.availableParallelism() - 1)), interOpNumThreads: 1,
      },
      read(start, count) {
        const result = new Float32Array(count * channels)
        const begin = Math.max(0, start), end = Math.min(frames, start + count)
        const pos = begin * bytesPerFrame, length = (end - begin) * bytesPerFrame
        let done = 0
        while (done < length) {
          const n = fs.readSync(source, result, (begin - start) * bytesPerFrame + done, length - done, pos + done)
          if (!n) throw new Error('Incomplete PCM input')
          done += n
        }
        return result
      },
      write(samples) {
        if (bytes + samples.byteLength > size || !samples.every(Number.isFinite)) throw new Error('Invalid audio output')
        let written = 0
        while (written < samples.byteLength) {
          const n = fs.writeSync(dest, samples, written, samples.byteLength - written)
          if (!n) throw new Error('Incomplete PCM write')
          written += n
        }
        bytes += written
      },
      progress(fraction) { process.parentPort?.postMessage(Math.floor(100 * fraction)) },
    })
    if (bytes !== size) throw new Error('Incomplete audio output')
  } finally {
    fs.closeSync(source)
    fs.closeSync(dest)
  }
}

void run(JSON.parse(fs.readFileSync(process.argv[2], 'utf8'))).then(() => process.exit(0), error => {
  process.stderr.write(String(error) + '\n', () => process.exit(1))
})
