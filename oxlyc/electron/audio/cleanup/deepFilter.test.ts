import path from 'node:path'
import { expect, it } from 'vitest'
import { denoise } from './deepFilter'
import type { CleanupContext } from './signalContext'

class Tensor {
  constructor(readonly type: string, readonly data: Float32Array, readonly dims: number[]) {}
  dispose() {}
}

// Exercise the actual STFT, normalization and synthesis without a network
// download. A center tap of one and unity band gains must be transparent.
function fixture(input: Float32Array, gain = 1) {
  const output = new Float32Array(input.length), progress: number[] = [], released: string[] = []
  const features: { erb: Float32Array; spec: Float32Array; steps: number }[] = []
  let written = 0
  const ctx: CleanupContext = {
    sessionOptions: {}, modelDir: 'models', frames: input.length,
    read(start, count) {
      const padded = new Float32Array(count)
      padded.set(input.subarray(Math.max(0, start), start + count), Math.max(0, -start))
      return padded
    },
    write(data) { output.set(data, written); written += data.length },
    progress: fraction => progress.push(fraction),
    ort: {
      Tensor,
      InferenceSession: {
        async create(file: string) {
          const model = path.basename(file)
          return {
            async release() { released.push(model) },
            async run({ feat_erb, feat_spec, emb }: Record<string, Tensor>) {
              if (model === 'enc.onnx') {
                const steps = feat_erb.dims[2]
                expect(feat_erb.dims).toEqual([1, 1, steps, 32])
                expect(feat_spec.dims).toEqual([1, 2, steps, 96])
                features.push({ erb: feat_erb.data, spec: feat_spec.data, steps })
                return { emb: feat_erb }
              }
              const steps = emb.dims[2]
              if (model === 'erb_dec.onnx') return { m: { data: new Float32Array(steps * 32).fill(gain) } }
              if (model !== 'df_dec.onnx') throw new Error('Unexpected model')
              const weights = new Float32Array(steps * 96 * 10)
              for (let i = 4; i < weights.length; i += 10) weights[i] = gain
              return { coefs: { data: weights } }
            },
          }
        },
      },
    } as unknown as CleanupContext['ort'],
  }
  return { ctx, output, progress, released, features, written: () => written }
}

it('keeps the initial sample, partial final hop and exact timing across recurrent block boundaries', async () => {
  const input = Float32Array.from({ length: 48000 * 9 + 17 }, (_, i) =>
    .3 * Math.cos(i * .11) + .2 * Math.sin(i * 1.3))
  const run = fixture(input)
  await denoise(run.ctx)
  expect(run.written()).toBe(input.length)
  expect(run.output.every((v, i) => Math.abs(v - input[i]) < 1e-6)).toBe(true)
  expect(run.progress.length).toBeGreaterThan(1)
  expect(run.progress.at(-1)).toBe(1)
  expect(run.released).toEqual(['enc.onnx', 'erb_dec.onnx', 'df_dec.onnx'])
  // Normalization must be continuous even when the GRU replays the last second.
  const [a, b] = run.features
  const overlap = 102
  expect(a.erb.subarray(-overlap * 32)).toEqual(b.erb.subarray(0, overlap * 32))
  for (const channel of [0, 1]) {
    const end = (channel + 1) * a.steps * 96, start = channel * b.steps * 96
    expect(a.spec.subarray(end - overlap * 96, end)).toEqual(b.spec.subarray(start, start + overlap * 96))
  }
})

it('supplies normalized features in real/imaginary planes and honors both decoders on sub-hop audio', async () => {
  const run = fixture(Float32Array.of(1), 0)
  await denoise(run.ctx)
  expect(run.written()).toBe(1)
  expect(run.output[0]).toBe(0)
  const [{ erb, spec, steps }] = run.features
  const db = 10 * Math.log10((1 / 960) ** 2 + 1e-10)
  expect(erb[0]).toBeCloseTo((db + 60) * .99 / 40, 5)
  expect(erb[31]).toBeCloseTo((db + 90) * .99 / 40, 5)
  expect(spec[0]).toBeCloseTo(1 / (960 * Math.sqrt(.99 * .001 + .01 / 960)), 5)
  expect(spec[1]).toBeLessThan(0)
  expect(spec[steps * 96 + 1]).toBeCloseTo(0, 6)
})

it('rejects invalid output without publishing it and frees sessions on failure', async () => {
  const run = fixture(Float32Array.of(.1, .2), NaN)
  await expect(denoise(run.ctx)).rejects.toThrow('Non-finite')
  expect(run.written()).toBe(0)
  expect(run.released).toHaveLength(3)
})
