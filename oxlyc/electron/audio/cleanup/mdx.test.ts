import { describe, expect, it, vi } from 'vitest'
import { runMdx } from './mdx'
import type { CleanupContext } from './signalContext'

const removeMusic = (ctx: CleanupContext) => runMdx(ctx, 'music')

function fixture(frames: number, sample: (i: number) => number, predict: (spectrum: Float32Array) => Float32Array) {
  const release = vi.fn(), disposeInput = vi.fn(), disposeOutput = vi.fn()
  class Tensor {
    constructor(public type: string, public data: Float32Array, public dims: number[]) {}
    dispose = disposeInput
  }
  const run = vi.fn(async ({ input }: { input: Tensor }) => {
    expect(input.dims).toEqual([1, 4, 3072, 256])
    return { output: { type: 'float32', data: predict(input.data), dispose: disposeOutput } }
  })
  const ort = { Tensor, InferenceSession: { create: async () => ({ run, release }) } }
  const write = vi.fn((_a: Float32Array) => {})
  const progress = vi.fn()
  const context: CleanupContext = {
    ort: ort as unknown as CleanupContext['ort'],
    frames, modelDir: 'models', sessionOptions: {}, write, progress,
    read(offset, count) {
      const pcm = new Float32Array(count * 2)
      for (let i = Math.max(0, -offset); i < Math.min(count, frames - offset); i++) {
        pcm[2 * i] = sample(2 * (offset + i))
        pcm[2 * i + 1] = sample(2 * (offset + i) + 1)
      }
      return pcm
    },
  }
  return { context, write, progress, run, disposeInput, disposeOutput, release }
}

describe('MDX-Net Inst HQ 3', () => {
  it('uses UVR stereo complex planes, calibrated subtraction and aligned overlap across chunks', async () => {
    const frames = 275_003
    const sample = (i: number) => {
      const phase = 2 * Math.PI * (i >> 1) / 6144
      return i % 2 ? .5 * Math.cos(120 * phase) : .25 * Math.sin(96 * phase)
    }
    const f = fixture(frames, sample, spectrum => {
      // Bin-centred tones at a hop boundary. Hann coherent gain is N/2.
      const bin = (p: number, k: number) => spectrum[(p * 3072 + k) * 256 + 16]
      expect(bin(0, 96)).toBeCloseTo(0, 3)
      expect(bin(1, 96)).toBeCloseTo(-384, 3)
      expect(bin(2, 120)).toBeCloseTo(768, 3)
      expect(bin(3, 120)).toBeCloseTo(0, 3)
      expect(bin(1, 2)).toBe(0)
      return spectrum
    })
    await removeMusic(f.context)
    expect(f.run).toHaveBeenCalledTimes(2)
    const result = new Float32Array(2 * frames)
    let index = 0
    for (const [block] of f.write.mock.calls) {
      result.set(block, index)
      index += block.length
    }
    expect(index).toBe(2 * frames)
    let maxError = 0
    for (let i = 2 * 6144; i < 2 * (frames - 6144); i++) {
      maxError = Math.max(maxError, Math.abs(result[i] + .022 * sample(i)))
    }
    expect(maxError).toBeLessThan(.001)
    expect(f.progress).toHaveBeenLastCalledWith(1)
    expect(f.disposeOutput).toHaveBeenCalledTimes(2)
    expect(f.disposeInput).toHaveBeenCalledOnce()
    expect(f.release).toHaveBeenCalledOnce()
  }, 15000)

  it('keeps a short silent clip silent and unpadded', async () => {
    const f = fixture(37, () => 0, s => s)
    await removeMusic(f.context)
    expect(f.run).not.toHaveBeenCalled()
    expect(f.write).toHaveBeenCalledWith(new Float32Array(74))
    expect(f.progress).toHaveBeenCalledWith(1)
  })

  it('rejects invalid model output and frees tensors and session even on failure', async () => {
    const f = fixture(37, () => .1, () => new Float32Array(2))
    await expect(removeMusic(f.context)).rejects.toThrow('Invalid MDX model output')
    expect(f.write).not.toHaveBeenCalled()
    expect(f.disposeOutput).toHaveBeenCalledOnce()
    expect(f.disposeInput).toHaveBeenCalledOnce()
    expect(f.release).toHaveBeenCalledOnce()
  })
})
