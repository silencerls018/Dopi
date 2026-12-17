// Mixed-radix Cooley–Tukey. Neither the 960-sample speech window nor the
// MDX window is a power of two. Precompute the permutation and reuse scratch
// buffers for the thousands of transforms within one audio worker.
export function createFft(size: number) {
  if (!Number.isSafeInteger(size) || size < 2) throw new Error('Invalid FFT size')
  const stages: Array<{ width: number; radix: number; block: number; stride: number }> = []
  const order = new Uint32Array(size)
  const cos = new Float64Array(size), sin = new Float64Array(size)
  const re = new Float64Array(size), im = new Float64Array(size)
  for (let i = 0; i < size; ++i) {
    cos[i] = Math.cos(2 * Math.PI * i / size)
    sin[i] = -Math.sin(2 * Math.PI * i / size)
  }
  let width = 1
  while (width < size) {
    const radix = [2, 3, 5, 7].find(r => size % (width * r) === 0)
    if (!radix) throw new Error('Unsupported FFT factor')
    const block = width * radix, stride = size / block
    stages.push({ width, radix, block, stride })
    for (let i = 0; i < size; i++) order[i] += Math.floor(i / width) % radix * stride
    width = block
  }
  const tr = new Float64Array(7), ti = new Float64Array(7)
  function transform(real: Float32Array, imag: Float32Array, inverse: boolean) {
    if (real.length !== size || imag.length !== size) throw new Error('Invalid FFT buffer size')
    for (let i = 0; i < size; i++) {
      re[i] = real[order[i]]
      im[i] = inverse ? -imag[order[i]] : imag[order[i]]
    }
    for (const { width, radix, block, stride } of stages) {
      for (let base = 0; base < size; base += block) {
        for (let j = 0; j < width; j++) {
          const a = base + j
          if (radix === 2) {
            const b = a + width, k = j * stride
            const r = re[b] * cos[k] - im[b] * sin[k], t = re[b] * sin[k] + im[b] * cos[k]
            re[b] = re[a] - r
            im[b] = im[a] - t
            re[a] += r
            im[a] += t
            continue
          }
          for (let p = 0; p < radix; p++) {
            const k = (j + p * width) * stride
            let r = re[a], t = im[a]
            for (let q = 1; q < radix; q++) {
              const b = a + q * width, w = q * k % size
              r += re[b] * cos[w] - im[b] * sin[w]
              t += re[b] * sin[w] + im[b] * cos[w]
            }
            tr[p] = r
            ti[p] = t
          }
          for (let p = 0; p < radix; p++) {
            re[a + p * width] = tr[p]
            im[a + p * width] = ti[p]
          }
        }
      }
    }
    for (let i = 0; i < size; i++) {
      real[i] = inverse ? re[i] / size : re[i]
      imag[i] = inverse ? -im[i] / size : im[i]
    }
  }
  return {
    forward: (real: Float32Array, imag: Float32Array) => transform(real, imag, false),
    inverse: (real: Float32Array, imag: Float32Array) => transform(real, imag, true),
  }
}
