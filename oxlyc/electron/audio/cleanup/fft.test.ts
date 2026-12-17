import { expect, it } from 'vitest'
import { createFft } from './fft'

it.each([960, 6144, 7680, 12])('preserves phase, scale and sample positions for %i points', size => {
  const fft = createFft(size)
  const signal = Float32Array.from({ length: size }, (_, i) => Math.sin(i * 6 * Math.PI / size) + (i === 1 ? 1 : 0))
  const re = signal.slice(), im = new Float32Array(size)
  fft.forward(re, im)
  expect(re[3]).toBeCloseTo(Math.cos(6 * Math.PI / size), 3)
  expect(im[3]).toBeCloseTo(-size / 2 - Math.sin(6 * Math.PI / size), 3)
  fft.inverse(re, im)
  expect(re.every((sample, i) => Math.abs(sample - signal[i]) < 1e-6 && Math.abs(im[i]) < 1e-6)).toBe(true)
})
