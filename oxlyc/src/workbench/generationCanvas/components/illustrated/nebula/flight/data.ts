import * as T from 'three'

const SIDE = [192, 144, 96, 32]
const STAR_BYTES = 14
const STAR_COUNT = 31017
const sizeOf = (n: number) => n * n * n * 6
const TOTAL = SIDE.reduce((total, n) => total + sizeOf(n), STAR_COUNT * STAR_BYTES)
export async function decodeVolume(packed: Uint8Array<ArrayBuffer>, signal?: AbortSignal) {
  const reader = new Blob([packed]).stream().pipeThrough(new DecompressionStream('gzip')).getReader()
  const bytes = new Uint8Array(TOTAL)
  let end = 0
  try {
    while (true) {
      signal?.throwIfAborted()
      const { value, done } = await reader.read()
      if (done) break
      if (end + value.length > TOTAL) throw Error('Unexpected volume size')
      bytes.set(value, end)
      end += value.length
    }
  } finally {
    await reader.cancel()
  }
  if (end !== TOTAL) throw Error('Incomplete light volume')
  return bytes
}
function texture(bytes: Uint8Array<ArrayBuffer>, w: number, h: number, d: number, repeat = false) {
  const tex = new T.Data3DTexture(bytes, w, h, d)
  tex.minFilter = tex.magFilter = T.LinearFilter
  if (repeat) tex.wrapS = tex.wrapT = tex.wrapR = T.RepeatWrapping
  tex.needsUpdate = true
  return tex
}
// Reconstruct planar deltas in short slices so a switch or drag can interrupt loading.
async function decodeGrid(source: Uint8Array, n: number, signal?: AbortSignal) {
  let lastYield = performance.now()
  const stride = n * 1.5
  const count = stride * n * n
  const data = new Uint8Array(count * 4)
  for (let k = 0; k < 4; k++) {
    for (let i = 0; i < count; i++) {
      if ((i & 262143) === 0 && performance.now() - lastYield > 6) {
        await new Promise<void>((resolve) => setTimeout(resolve, 0))
        signal?.throwIfAborted()
        lastYield = performance.now()
      }
      const idx = i * 4 + k
      const l = i % stride ? data[idx - 4] : 0
      const t = i >= stride ? data[idx - 4 * stride] : 0
      const c = i >= stride && i % stride ? data[idx - 4 * stride - 4] : 0
      const predicted = Math.max(Math.min(l, t), Math.min(Math.max(l, t), l + t - c))
      data[idx] = predicted + source[i + k * count]
    }
  }
  return texture(data, stride, n, n)
}
function mulberry(seed: number) {
  return () => {
    seed = (seed + 0x6d2b79f5) >>> 0
    let z = Math.imul(seed ^ (seed >>> 15), seed | 1)
    z ^= z + Math.imul(z ^ (z >>> 7), 61 | z)
    return ((z ^ (z >>> 14)) >>> 0) / 4294967296
  }
}
export async function buildField(raw: Uint8Array, signal?: AbortSignal) {
  let offset = 0
  const fields: T.Data3DTexture[] = []
  for (const n of SIDE) {
    signal?.throwIfAborted()
    fields.push(await decodeGrid(raw.subarray(offset, offset + sizeOf(n)), n, signal))
    offset += sizeOf(n)
  }
  const rand = mulberry(0x91c438)
  const shift = mulberry(9732)
  const noise = new Uint8Array(64 ** 3 * 4)
  for (let i = 0; i < noise.length; i++) noise[i] = rand() * 256
  fields.push(texture(noise, 64, 64, 64, true))
  const values = new DataView(raw.buffer, raw.byteOffset + offset)
  const pos = new Float32Array(STAR_COUNT * 3),
    tint = new Float32Array(STAR_COUNT * 4)
  for (let j = 0; j < STAR_COUNT; j++) {
    const i = j * STAR_BYTES
    for (let k = 0; k < 3; k++) pos[j * 3 + k] = values.getFloat32(i + 4 * k, true)
    const heat = values.getUint8(i + 12) / 1.5
    const bias = values.getUint8(i + 13) / 127 - 1
    tint[j * 4] = 1 + Math.min(0, bias)
    tint[j * 4 + 1] = j === 1 ? 0.94 : j >= 4 && j < 10 ? 0.19 : 0.79
    tint[j * 4 + 2] = 1 - Math.max(0, bias)
    tint[j * 4 + 3] = (heat * 2.25) / 255
  }
  const stars = new T.BufferGeometry()
  stars.setAttribute('position', new T.BufferAttribute(pos, 3))
  stars.setAttribute('tint', new T.BufferAttribute(tint, 4))
  return { fields, stars, shift: new T.Vector3(shift() * 64, shift() * 64, shift() * 64) }
}
