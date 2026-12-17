import path from 'node:path'
import type { InferenceSession } from 'onnxruntime-node'
import { createFft } from './fft'
import type { CleanupContext } from './signalContext'

// DeepFilterNet3_onnx.tar.gz, config.ini [df]. Feature layout and scaling follow
// https://github.com/Rikorose/DeepFilterNet/tree/main/libDF/src (lib.rs, tract.rs).
const FFT = 960, HOP = 480, BINS = 481, BANDS = 32, LOW = 96
const TAPS = 5, LOOKAHEAD = 2
const BLOCK = 800, HISTORY = 100 // 8 s of output, 1 s to warm up the recurrent layers
const window = Float32Array.from({ length: FFT }, (_, i) =>
  Math.sin(Math.PI / 2 * Math.sin(Math.PI * (i + .5) / FFT) ** 2))

// Equal steps on the ERB scale with a minimum of two 50 Hz bins per band.
const edges = [0]
for (let i = 1; i < BANDS; i++) {
  const base = 24.7 * 9.265
  const hz = base * Math.expm1(Math.log1p(24000 / base) * i / BANDS)
  edges.push(Math.max(edges[i - 1] + 2, Math.round(hz / 50)))
}
edges.push(BINS)

function createNormalizer() {
  return {
    mean: Float32Array.from({ length: BANDS }, (_, b) => -60 - 30 * b / (BANDS - 1)),
    magnitude: Float32Array.from({ length: LOW }, (_, k) => .001 - .0009 * k / (LOW - 1)),
  }
}

type Transform = ReturnType<typeof createFft>
type Normalizer = ReturnType<typeof createNormalizer>

function analyze(fft: Transform, samples: Float32Array, steps: number, norm: Normalizer) {
  const erb = new Float32Array(steps * BANDS), spec = new Float32Array(2 * steps * LOW)
  const real = new Float32Array(steps * BINS), imag = new Float32Array(steps * BINS)
  const re = new Float32Array(FFT), im = new Float32Array(FFT)
  // Save the normalization state at the start of the next block's overlap.
  // Replaying the context must not advance the running averages twice.
  const mean = norm.mean.slice(), magnitude = norm.magnitude.slice()
  for (let t = 0; t < steps; t++) {
    if (t === steps - HISTORY - LOOKAHEAD) {
      norm.mean.set(mean)
      norm.magnitude.set(magnitude)
    }
    for (let i = 0; i < FFT; i++) re[i] = samples[t * HOP + i] * window[i]
    im.fill(0)
    fft.forward(re, im)
    real.set(re.subarray(0, BINS), t * BINS)
    imag.set(im.subarray(0, BINS), t * BINS)
    // The model expects a 1/N-normalized FFT. Retain unscaled bins for
    // synthesis because our inverse already divides by N.
    for (let b = 0; b < BANDS; b++) {
      let energy = 0
      for (let k = edges[b]; k < edges[b + 1]; k++) energy += re[k] ** 2 + im[k] ** 2
      const db = 10 * Math.log10(energy / ((edges[b + 1] - edges[b]) * FFT ** 2) + 1e-10)
      mean[b] = .99 * mean[b] + .01 * db
      erb[t * BANDS + b] = (db - mean[b]) / 40
    }
    for (let k = 0; k < LOW; k++) {
      magnitude[k] = .99 * magnitude[k] + .01 * Math.sqrt(re[k] ** 2 + im[k] ** 2) / FFT
      const scale = FFT * Math.sqrt(Math.max(magnitude[k], 1e-20))
      spec[t * LOW + k] = re[k] / scale
      spec[(steps + t) * LOW + k] = im[k] / scale
    }
  }
  return { erb, spec, real, imag, steps }
}

type Analysis = ReturnType<typeof analyze>

async function predict(ctx: CleanupContext, sessions: InferenceSession[], { erb, spec, steps }: Analysis) {
  const [encoder, mask, filter] = sessions
  const encoded = await encoder.run({
    feat_erb: new ctx.ort.Tensor('float32', erb, [1, 1, steps, BANDS]),
    feat_spec: new ctx.ort.Tensor('float32', spec, [1, 2, steps, LOW]),
  })
  try {
    const { emb, e0, e1, e2, e3, c0 } = encoded
    const { m } = await mask.run({ emb, e0, e1, e2, e3 })
    const { coefs } = await filter.run({ emb, c0 }, ['coefs'])
    const gains = m.data, weights = coefs.data
    if (!(gains instanceof Float32Array) || gains.length !== steps * BANDS ||
        !(weights instanceof Float32Array) || weights.length !== steps * LOW * TAPS * 2) {
      throw new Error('Invalid DeepFilterNet3 decoder output')
    }
    return { gains, weights }
  } finally {
    for (const tensor of Object.values(encoded)) tensor.dispose()
  }
}

function synthesize(fft: Transform, { real, imag, steps }: Analysis, prediction: Awaited<ReturnType<typeof predict>>,
  history: number, overlap: Float32Array, output: Float32Array) {
  const { gains, weights } = prediction
  const re = new Float32Array(FFT), im = new Float32Array(FFT)
  let offset = history ? 0 : -HOP // discard the startup half-window
  for (let t = history; t < steps - LOOKAHEAD; t++) {
    const frame = t + LOOKAHEAD
    // The decoder predicts five complex taps in chronological order. The
    // bottom 96 bins use these taps on the original (unmasked) spectrum.
    for (let k = 0; k < LOW; k++) {
      let r = 0, i = 0
      for (let tap = 0; tap < TAPS; tap++) {
        const index = (frame - TAPS + 1 + tap) * BINS + k
        if (index < 0) continue
        const w = ((frame * LOW + k) * TAPS + tap) * 2
        r += real[index] * weights[w] - imag[index] * weights[w + 1]
        i += real[index] * weights[w + 1] + imag[index] * weights[w]
      }
      re[k] = r
      im[k] = i
    }
    for (let b = 0; b < BANDS; b++) {
      const gain = gains[frame * BANDS + b]
      for (let k = Math.max(LOW, edges[b]); k < edges[b + 1]; k++) {
        re[k] = real[t * BINS + k] * gain
        im[k] = imag[t * BINS + k] * gain
      }
    }
    im[0] = im[HOP] = 0
    for (let k = 1; k < HOP; k++) {
      re[FFT - k] = re[k]
      im[FFT - k] = -im[k]
    }
    fft.inverse(re, im)
    for (let i = 0; i < HOP; i++) {
      if (offset >= 0 && offset + i < output.length) output[offset + i] = overlap[i] + re[i] * window[i]
      overlap[i] = re[i + HOP] * window[i + HOP]
    }
    offset += HOP
  }
}

/** Mono PCM at 48 kHz. Keep the recurrent model's working set independent of clip length. */
export async function denoise(ctx: CleanupContext): Promise<void> {
  if (!Number.isSafeInteger(ctx.frames) || ctx.frames <= 0) throw new Error('Invalid DeepFilterNet3 input length')
  const sessions: InferenceSession[] = []
  try {
    for (const file of ['enc.onnx', 'erb_dec.onnx', 'df_dec.onnx']) {
      sessions.push(await ctx.ort.InferenceSession.create(path.join(ctx.modelDir, file), ctx.sessionOptions))
    }
    const fft = createFft(FFT), norm = createNormalizer(), overlap = new Float32Array(HOP)
    const total = Math.ceil(ctx.frames / HOP) + 1
    let written = 0
    for (let start = 0; start < total; start += BLOCK) {
      const count = Math.min(total - start, BLOCK), history = Math.min(start, HISTORY)
      const steps = history + count + LOOKAHEAD
      const input = ctx.read((start - history - 1) * HOP, (steps + 1) * HOP)
      const analysis = analyze(fft, input, steps, norm)
      const prediction = await predict(ctx, sessions, analysis)
      const output = new Float32Array(Math.min(ctx.frames - written, (count - (start ? 0 : 1)) * HOP))
      synthesize(fft, analysis, prediction, history, overlap, output)
      if (!output.every(Number.isFinite)) throw new Error('Non-finite DeepFilterNet3 output')
      ctx.write(output)
      written += output.length
      ctx.progress(written / ctx.frames)
    }
  } finally {
    await Promise.all(sessions.map(session => session.release()))
  }
}
