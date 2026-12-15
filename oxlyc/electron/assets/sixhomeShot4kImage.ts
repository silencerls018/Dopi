import { execFile } from 'node:child_process'
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { promisify } from 'node:util'
import { resolveFfmpegPath } from '../export/ffmpegPath'
import { probeMediaMetadata } from '../export/mediaProbe'
import { sniffMediaContentType } from './sniffMediaContentType'

const width = 3840, height = 2160
const run = promisify(execFile)

function pngSize(bytes: Buffer) {
  if (bytes.length > 44 && bytes.subarray(0, 8).toString('hex') === '89504e470d0a1a0a' &&
      bytes.toString('ascii', 12, 16) === 'IHDR' && bytes.toString('ascii', bytes.length - 8, bytes.length - 4) === 'IEND') {
    return {width: bytes.readUInt32BE(16), height: bytes.readUInt32BE(20)}
  }
}

/** Fit the whole drawing on an opaque white 4K canvas. Do not upscale a smaller delivery. */
export async function fitSixhomeShot4kImage(bytes: Buffer) {
  const contentType = sniffMediaContentType(bytes)
  const ext = contentType === 'image/png' ? 'png' : contentType === 'image/jpeg' ? 'jpg' : contentType === 'image/webp' ? 'webp' : undefined
  if (!contentType || !ext) throw new Error('六家站位图的实际格式无法确认。')
  const size = pngSize(bytes)
  if (size && size.width > 0 && size.height > 0 && size.width <= width && size.height <= height) return {bytes, contentType, ...size}
  const dir = await mkdtemp(path.join(tmpdir(), 'oxlyc-shot-4k-'))
  try {
    const input = path.join(dir, 'source.' + ext), output = path.join(dir, 'delivery.png')
    await writeFile(input, bytes)
    const actual = size ?? await probeMediaMetadata(input)
    if (!actual.width || !actual.height) throw new Error('无法读取六家站位图的实际尺寸。')
    if (actual.width <= width && actual.height <= height) return {bytes, contentType, width:actual.width, height:actual.height}
    const binary = resolveFfmpegPath()
    if (!binary) throw new Error('缺少生成 4K 站位图交付文件所需的 FFmpeg。')
    const filter = '[0:v]scale=3840:2160:force_original_aspect_ratio=decrease:flags=lanczos,format=rgba,setsar=1[draw];' +
      'color=c=white:s=3840x2160:r=1,format=rgb24[paper];[paper][draw]overlay=(W-w)/2:(H-h)/2:format=rgb,format=rgb24'
    await run(binary, ['-nostdin','-v','error','-protocol_whitelist','file,pipe','-f','image2','-pattern_type','none','-i',input,
      '-filter_complex_threads','1','-filter_complex',filter,'-frames:v','1','-threads','2',output], { windowsHide:true, timeout:60000 })
    const fitted = await readFile(output), measured = pngSize(fitted)
    if (measured?.width !== width || measured.height !== height) throw new Error('六家站位图交付文件的实际尺寸未通过核验。')
    return {bytes:fitted, contentType:'image/png', ...measured}
  } finally {
    await rm(dir, {recursive:true, force:true})
  }
}
