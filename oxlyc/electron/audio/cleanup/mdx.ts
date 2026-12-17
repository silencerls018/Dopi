import path from 'node:path'
import { createFft } from './fft'
import type { CleanupContext } from './signalContext'
import { mdxModels, type MdxStep } from './mdxModels'

const HOP = 1024

function createTransform(FFT: number, BINS: number, STEPS: number) {
  const HALF = FFT / 2, PLANE = BINS * STEPS, CHUNK = HOP * (STEPS - 1)
  const fft = createFft(FFT)
  const real = new Float32Array(FFT), imag = new Float32Array(FFT)
  const window = Float32Array.from({ length: FFT }, (_, i) => .5 - .5 * Math.cos(2 * Math.PI * i / FFT))
  const weights = new Float32Array(CHUNK)
  for (let t = 0; t < STEPS; t++) {
    const start = t * HOP - HALF
    for (let i = Math.max(0, -start); i < Math.min(FFT, CHUNK - start); i++) {
      weights[start + i] += window[i] ** 2
    }
  }

  // Centered periodic Hann STFT, reflect padding at the chunk edges. The
  // four planes are L real, L imaginary, R real, R imaginary, time last.
  function analyze(samples: Float32Array, spectrum: Float32Array) {
    for (let c = 0; c < 2; c++) {
      for (let t = 0; t < STEPS; t++) {
        const start = t * HOP - HALF
        for (let i = 0; i < FFT; i++) {
          const j = start + i
          const frame = j < 0 ? -j : j >= CHUNK ? 2 * CHUNK - 2 - j : j
          real[i] = samples[2 * frame + c] * window[i]
        }
        imag.fill(0)
        fft.forward(real, imag)
        // UVR leaves the first three bins and the Nyquist frequency out.
        const plane = c * 2 * PLANE + t
        for (let k = 3; k < BINS; k++) {
          spectrum[plane + k * STEPS] = real[k]
          spectrum[plane + PLANE + k * STEPS] = imag[k]
        }
      }
    }
  }

  function synthesize(prediction: Float32Array, music: Float32Array) {
    music.fill(0)
    for (let c = 0; c < 2; c++) {
      for (let t = 0; t < STEPS; t++) {
        const plane = c * 2 * PLANE + t
        real[0] = prediction[plane]
        // Karaoke and bass have fewer predicted bins than the FFT half-width.
        // Clear both sides including Nyquist before reconstructing the symmetry.
        real.fill(0, BINS, FFT - BINS + 1)
        imag.fill(0, BINS, FFT - BINS + 1)
        imag[0] = 0
        for (let k = 1; k < BINS; k++) {
          real[FFT - k] = real[k] = prediction[plane + k * STEPS]
          imag[k] = prediction[plane + PLANE + k * STEPS]
          imag[FFT - k] = -imag[k]
        }
        fft.inverse(real, imag)
        const start = t * HOP - HALF
        for (let i = Math.max(0, -start); i < Math.min(FFT, CHUNK - start); i++) {
          music[2 * (start + i) + c] += real[i] * window[i]
        }
      }
    }
    for (let i = 0; i < CHUNK; i++) {
      music[2 * i] /= weights[i]
      music[2 * i + 1] /= weights[i]
    }
  }
  return { analyze, synthesize }
}

// Two adjacent UVR chunks share one FFT window. Normalize their Hann
// weights only in this overlap so memory stays independent of clip length.
function crossfadeWeights(FFT: number, CHUNK: number) {
  const hann = (i: number) => Math.sin(Math.PI * i / (CHUNK - 1)) ** 2
  return Float32Array.from({ length: FFT }, (_, i) => hann(i) / (hann(i) + hann(FFT - 1 - i)))
}

export async function runMdx(ctx: CleanupContext, step: MdxStep): Promise<void> {
  const { fft: FFT, bins: BINS, steps: STEPS, gain, download } = mdxModels[step]
  const HALF = FFT / 2, PLANE = BINS * STEPS, CHUNK = HOP * (STEPS - 1), STRIDE = CHUNK - FFT
  const transform = createTransform(FFT, BINS, STEPS)
  const spectrum = new Float32Array(4 * PLANE)
  const music = new Float32Array(2 * CHUNK)
  const tail = new Float32Array(2 * FFT)
  const fade = crossfadeWeights(FFT, CHUNK)
  const file = path.join(ctx.modelDir, download)
  const session = await ctx.ort.InferenceSession.create(file, ctx.sessionOptions)
  try {
    const input = new ctx.ort.Tensor('float32', spectrum, [1, 4, BINS, STEPS])
    try {
      for (let offset = -HALF; offset < ctx.frames; offset += STRIDE) {
        const samples = ctx.read(offset, CHUNK)
        if (samples.length !== 2 * CHUNK) throw new Error('Invalid stereo PCM block')
        if (samples.some(sample => sample !== 0)) {
          transform.analyze(samples, spectrum)
          const { output } = await session.run({ input })
          try {
            if (output?.type !== 'float32' || output.data.length !== spectrum.length) {
              throw new Error('Invalid MDX model output')
            }
            transform.synthesize(output.data as Float32Array, music)
          } finally {
            output?.dispose()
          }
        } else {
          music.fill(0)
        }
        if (offset >= 0) {
          for (let i = 0; i < tail.length; i++) music[i] = tail[i] + (music[i] - tail[i]) * fade[i >> 1]
        }
        tail.set(music.subarray(2 * STRIDE))

        const end = ctx.frames - offset <= CHUNK - HALF ? ctx.frames - offset : STRIDE
        const begin = Math.max(0, -offset)
        const vocals = new Float32Array(2 * (end - begin))
        for (let i = 0; i < vocals.length; i++) {
          const j = i + 2 * begin
          const primary = gain * music[j]
          vocals[i] = step === 'music' || step === 'reverb' ? samples[j] - primary : primary
          if (!Number.isFinite(vocals[i])) throw new Error('Invalid MDX audio sample')
        }
        ctx.write(vocals)
        ctx.progress((offset + end) / ctx.frames)
        if (offset + end === ctx.frames) break
      }
    } finally {
      input.dispose()
    }
  } finally {
    await session.release()
  }
}
