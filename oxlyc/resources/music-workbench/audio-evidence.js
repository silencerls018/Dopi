const { execFile } = require('node:child_process')

function inspectPcm(buffer, sampleRate = 8000) {
  const count = Math.floor(buffer.length / 4)
  if (count < sampleRate) throw new Error('音频太短，无法检测')
  const energies = []
  let peak = 0, clipped = 0
  for (let start = 0; start < count; start += sampleRate) {
    let squares = 0
    const end = Math.min(count, start + sampleRate)
    for (let index = start; index < end; index++) {
      const value = buffer.readFloatLE(index * 4)
      if (!Number.isFinite(value)) throw new Error('音频采样无效')
      peak = Math.max(peak, Math.abs(value)); if (Math.abs(value) >= 0.999) clipped++
      squares += value * value
    }
    energies.push(Math.sqrt(squares / (end - start)))
  }
  const sections = Array.from({ length: 6 }, (_, index) => {
    const values = energies.slice(Math.floor(index * energies.length / 6), Math.max(Math.floor((index + 1) * energies.length / 6), Math.floor(index * energies.length / 6) + 1))
    const rms = values.reduce((sum, value) => sum + value, 0) / values.length
    return { start: Math.round(index * count / sampleRate / 6), end: Math.round((index + 1) * count / sampleRate / 6), db: Math.round(20 * Math.log10(Math.max(rms, 0.00001))) }
  })
  return { status: 'measured', duration: Math.round(count / sampleRate), peakDb: Math.round(20 * Math.log10(Math.max(peak, 0.00001))),
    clippedPercent: Math.round(clipped / count * 10000) / 100, sections, basis: '本地音频采样；响度不是情绪、配器或版权判断' }
}

async function inspectAudio(filePath) {
  try {
    const executable = require('@ffmpeg-installer/ffmpeg').path.replace(/app\.asar([/\\])/, 'app.asar.unpacked$1')
    const buffer = await new Promise((resolve, reject) => execFile(executable,
      ['-v', 'error', '-nostdin', '-i', filePath, '-t', '601', '-vn', '-ac', '1', '-ar', '8000', '-f', 'f32le', 'pipe:1'],
      { windowsHide: true, timeout: 25000, maxBuffer: 20 * 1024 * 1024, encoding: 'buffer' },
      (error, stdout) => error ? reject(error) : resolve(stdout)))
    return inspectPcm(buffer)
  } catch { return { status: 'unavailable', basis: '未能检测音频，请手动试听核对时长与质量' } }
}
module.exports = { inspectPcm, inspectAudio }
