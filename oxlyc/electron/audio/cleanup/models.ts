import { net } from 'electron'
import fs from 'node:fs'
import path from 'node:path'
import { createHash } from 'node:crypto'
import { Readable } from 'node:stream'
import { extract } from 'tar'
import { audioLocation, checkFolder } from './modelLocation'
import type { AudioStep } from '../../shared/audioCleanup'
import { mdxModels } from './mdxModels'

const df = 'DeepFilterNet3_onnx.tar.gz'
const noiseBase = 'https://modelscope.cn/models/pengzhendong/DeepFilterNet/resolve/71a8d597e61f4cea2a6c9005271797fcdf238f18/DeepFilterNet3_onnx/'
const noiseSizes: Record<string, number> = { 'enc.onnx': 1954042, 'df_dec.onnx': 3340803, 'erb_dec.onnx': 3292397 }
export const models = {
  ...mdxModels,
  noise: {
    name: 'DeepFilterNet3', download: df, bytes: 7983136,
    digest: 'c94d91f70911001c946e0fabb4aa9adc37045f45a03b56008cb0c8244cb63616',
    files: {
      'enc.onnx': '7c5399d3da8a50ebef1c1a0ae421b33376aa5e45d0e92df16da7e83c9c131916',
      'df_dec.onnx': '23114ce3b0f6464b763ee62f7bb8aab6b2a129a21eabd5bcfe59413db05f278a',
      'erb_dec.onnx': 'ab669a1d10afe20911728b33053a452071042317a90581092b325da7b2f9d895',
    },
    urls: [
      'https://cdn.jsdelivr.net/gh/Rikorose/DeepFilterNet@main/models/' + df,
      'https://api.github.com/repos/Rikorose/DeepFilterNet/contents/models/' + df,
      'https://raw.githubusercontent.com/Rikorose/DeepFilterNet/main/models/' + df,
    ],
  },
}
export type Model = typeof models[AudioStep]
export const modelDirectory = (root: string, model: Model) => path.join(root, model.name + '-' + model.digest.slice(0, 12))
export const modelBytes = (model: Model) => model.download === df
  ? Object.values(noiseSizes).reduce((sum, n) => sum + n, 0) : model.bytes
type Reporter = (percent: number) => void

export async function verified(dir: string, model: Model, signal?: AbortSignal) {
  await checkFolder(dir)
  for (const [name, digest] of Object.entries(model.files)) {
    const file = path.join(dir, name)
    if (!fs.existsSync(file)) return false
    if (!(await fs.promises.lstat(file)).isFile()) throw new Error('模型文件无效，请更换保存位置。')
    const hash = createHash('sha256')
    for await (const bytes of fs.createReadStream(file, { signal })) hash.update(bytes)
    if (hash.digest('hex') !== digest) return false
  }
  return true
}

async function download(url: string, dir: string, model: Pick<Model, 'bytes' | 'download' | 'digest'>, signal: AbortSignal, report: Reporter) {
  signal.throwIfAborted()
  const controller = new AbortController()
  const combined = AbortSignal.any([signal, controller.signal, AbortSignal.timeout(15 * 60_000)])
  const timer = setTimeout(() => controller.abort(), 18_000)
  try {
    report(0)
    const response = await net.fetch(url, {
      signal: combined, credentials: 'omit', cache: 'no-store',
      headers: url.startsWith('https://api.github.com/') ? { Accept: 'application/vnd.github.raw+json' } : {},
    })
    if (!response.ok || !response.body) throw new Error('HTTP ' + response.status)
    let total = 0
    const hash = createHash('sha256')
    const dest = await fs.promises.open(path.join(dir, model.download), 'w')
    try {
      for await (const chunk of Readable.fromWeb(response.body as never)) {
        combined.throwIfAborted()
        timer.refresh()
        total += chunk.length
        if (total > model.bytes) throw new Error('Unexpected audio model size')
        hash.update(chunk)
        await dest.writeFile(chunk)
        report(Math.floor(total * 100 / model.bytes))
      }
      if (total !== model.bytes || hash.digest('hex') !== model.digest) throw new Error('Audio model checksum mismatch')
    } finally { await dest.close() }
  } finally { clearTimeout(timer); controller.abort() }
}

// ModelScope hosts the exact three ONNX files instead of the upstream archive.
// Share the cache key and file hashes so either source remains usable offline.
async function downloadNoise(dir: string, signal: AbortSignal, report: Reporter) {
  const total = modelBytes(models.noise)
  let completed = 0
  for (const [downloadName, digest] of Object.entries(models.noise.files)) {
    const bytes = noiseSizes[downloadName]
    await download(noiseBase + downloadName, dir, { download: downloadName, digest, bytes }, signal,
      percent => report(Math.floor((completed * 100 + percent * bytes) / total)))
    completed += bytes
  }
}

async function install(dir: string, model: Model, signal: AbortSignal, report: Reporter) {
  const sources = model.download === df ? [noiseBase, ...model.urls] : model.urls
  for (const url of sources) {
    signal.throwIfAborted()
    try {
      if (url === noiseBase) return await downloadNoise(dir, signal, report)
      await download(url, dir, model, signal, report)
      if (model.download === df) {
        const file = path.join(dir, df)
        await extract({ cwd: dir, file, strict: true, strip: 2,
          filter: name => Object.keys(model.files).some(key => name === 'tmp/export/' + key) })
        await fs.promises.unlink(file)
        if (!await verified(dir, model, signal)) throw new Error('降噪模型解压校验失败。')
      }
      return
    } catch (error) {
      signal.throwIfAborted()
      const code = (error as NodeJS.ErrnoException).code
      if (code === 'ENOSPC') throw new Error('磁盘空间不足，请在「文件与保存」更换模型位置。', { cause: error })
      if (code === 'EACCES' || code === 'EPERM' || code === 'EROFS') throw new Error('无法写入模型目录，请更换保存位置。', { cause: error })
      if (url === sources.at(-1)) throw new Error(model.name + ' 下载或校验失败，请检查网络后重试。', { cause: error })
    }
  }
}

export async function ensureAudioModel(step: AudioStep, signal: AbortSignal, report: Reporter): Promise<string> {
  const model = models[step]
  const { root } = audioLocation()
  await checkFolder(root)
  const final = modelDirectory(root, model)
  if (await verified(final, model, signal)) return final
  await fs.promises.mkdir(root, { recursive: true })
  const temp = await fs.promises.mkdtemp(path.join(root, '.install-'))
  try {
    await install(temp, model, signal, report)
    signal.throwIfAborted()
    // Replace only known weights, never remove a pre-existing user directory.
    await fs.promises.mkdir(final, { recursive: true })
    await checkFolder(final)
    for (const name of Object.keys(model.files)) await fs.promises.rename(path.join(temp, name), path.join(final, name))
    return final
  } finally {
    await fs.promises.rm(temp, { recursive: true, force: true, maxRetries: 3 })
  }
}
