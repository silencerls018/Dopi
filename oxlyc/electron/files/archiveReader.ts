import { Worker } from 'node:worker_threads'
import { restoreZipNames } from '../ai/nativeCanvas/skillZip'
import { NATIVE_SKILL_LIMITS, validateSkillFileSet, type NativeSkillFile } from '../ai/nativeCanvas/skillFiles'

export function isArchiveFile(name: string, bytes?: Uint8Array): boolean {
  if (/\.(docx|xlsx|pptx|odt|ods|odp)$/i.test(name)) return false
  if (/\.(zip|zipx|7z|rar|tar|gz|tgz|bz2|tbz2?|xz|txz|lzma|lz|zst|tzst|cab|iso|cpio|ar|a|jar|war|ear|apk|xpi|whl|nupkg|001)$/i.test(name)) return true
  if (!bytes) return false
  const signature = Buffer.from(bytes.subarray(0, 8)).toString('hex')
  return /^(504b0304|504b0506|377abcaf271c|526172211a07|1f8b08|425a68|fd377a585a00|28b52ffd|4d534346)/.test(signature)
    || Buffer.from(bytes.subarray(257, 262)).toString() === 'ustar'
}

// The worker never extracts paths onto disk. A slow/corrupt archive is terminable
// without freezing Electron. Decompression and content bounds apply before reads.
const workerSource = String.raw`
const { parentPort, workerData } = require('node:worker_threads');
(async () => {
  const { ArchiveReader, libarchiveWasm } = require(workerData.modulePath);
  let input = Buffer.from(workerData.bytes);
  // GZIP is also used for a single text file, without a TAR container.
  if (input[0] === 0x1f && input[1] === 0x8b) {
    const decoded = require('node:zlib').gunzipSync(input, { maxOutputLength: workerData.limits.totalBytes });
    if (decoded.subarray(257, 262).toString() !== 'ustar') {
      if (decoded.length > workerData.limits.fileBytes) throw new Error('压缩包单文件超过 8 MB 读取上限');
      parentPort.postMessage({ files: [{ relativePath: (workerData.fileName || 'content.gz').replace(/\.gz$/i, ''), bytes: decoded }] }); return;
    }
    input = decoded;
  }
  const mod = await libarchiveWasm();
  let reader;
  try {
    reader = new ArchiveReader(mod, new Int8Array(input));
    const files = []; let count = 0, total = 0;
    for (const entry of reader.entries()) {
      if (++count > workerData.limits.files) throw new Error('压缩包文件数量超过 512 个限制');
      if (entry.isEncrypted()) throw new Error('压缩包已加密；请先使用密码解压后重新上传');
      const name = entry.getPathname(), kind = entry.getFiletype(), size = entry.getSize();
      if (!name) throw new Error('无法识别压缩包内文件名编码，请重新压缩后上传');
      if (entry.getSymlinkTarget() || entry.getHardlinkTarget() || !['File', 'Directory'].includes(kind)) throw new Error('压缩包不能包含符号链接、硬链接或特殊文件');
      if (kind === 'Directory') continue;
      if (!Number.isSafeInteger(size) || size < 0 || size > workerData.limits.fileBytes) throw new Error('压缩包单文件超过 8 MB 读取上限');
      const chunks = []; let actual = 0;
      for (;;) {
        const bytes = reader.readData(65536);
        if (!bytes.length) break;
        actual += bytes.length; total += bytes.length;
        if (actual > workerData.limits.fileBytes || total > workerData.limits.totalBytes) throw new Error('压缩包解压体积超过限制（单文件 8 MB，总计 32 MB）');
        chunks.push(Buffer.from(bytes));
      }
      if (size && actual !== size) throw new Error('压缩包内容不完整或缺少分卷');
      files.push({ relativePath: name.replace(/^(\.\/)+/, ''), bytes: Buffer.concat(chunks) });
    }
    const error = mod.error_string(reader.archive);
    if (error) throw new Error(error);
    parentPort.postMessage({ files });
  } finally { reader?.free(); }
})().catch(error => parentPort.postMessage({ error: error instanceof Error ? error.message : String(error) }));
`

function archiveError(error: string): Error {
  if (/[\u4e00-\u9fff]/.test(error)) return new Error(error)
  if (/password|passphrase|encrypted|encryption/i.test(error)) return new Error('压缩包已加密；请先使用密码解压后重新上传。')
  if (/larger than|buffer too large|out of memory|memory access|cannot enlarge/i.test(error)) return new Error('压缩包解压体积或内存需求超过读取上限，请拆成较小压缩包后上传。')
  if (/pathname|charset|character.*conversion|invalid.*utf/i.test(error)) return new Error('无法识别压缩包内的文件名编码，请重新压缩后上传；无需把压缩包转成文本。')
  if (/volume|truncated|incomplete|end.of.file|damaged|corrupt|crc|checksum/i.test(error)) return new Error('压缩包损坏、不完整或缺少分卷，请检查文件完整性后重新上传。')
  return new Error(`无法解压此文件：压缩格式或压缩方法暂不受支持，或文件已损坏。无需转换成 UTF-8。${error ? `（${error.slice(0, 180)}）` : ''}`)
}

export async function readArchiveFiles(bytes: Uint8Array, signal?: AbortSignal, fileName = 'content.gz'): Promise<NativeSkillFile[]> {
  signal?.throwIfAborted()
  if (bytes.byteLength > NATIVE_SKILL_LIMITS.archiveBytes) throw new Error('压缩包超过 32 MB 读取上限')
  return new Promise((resolve, reject) => {
    const worker = new Worker(workerSource, { eval: true, workerData: { modulePath: require.resolve('libarchive-wasm'), bytes, fileName, limits: NATIVE_SKILL_LIMITS },
      resourceLimits: { maxOldGenerationSizeMb: 128, stackSizeMb: 4 } })
    let done = false
    const finish = (error?: Error, files?: NativeSkillFile[]) => {
      if (done) return
      done = true; clearTimeout(timer); signal?.removeEventListener('abort', abort)
      void worker.terminate()
      if (error) reject(error); else resolve(files!)
    }
    const abort = () => finish(new Error('压缩包读取已取消'))
    const timer = setTimeout(() => finish(new Error('压缩包解压超过 20 秒，请检查文件或拆成较小压缩包')), 20_000)
    signal?.addEventListener('abort', abort, { once: true })
    if (signal?.aborted) { abort(); return }
    worker.once('error', error => finish(archiveError(error.message)))
    worker.once('exit', code => { if (!done) finish(new Error(`压缩包解压进程意外结束（${code}）`)) })
    worker.once('message', (result: { error?: string; files?: NativeSkillFile[] }) => {
      if (result.error) { finish(archiveError(result.error)); return }
      try {
        let files = result.files || []
        if (files.some(file => file.relativePath.includes('*')) && Buffer.from(bytes.subarray(0, 4)).toString('hex') === '504b0304') {
          files = restoreZipNames(bytes, files)
        }
        validateSkillFileSet(files)
        finish(undefined, files)
      } catch (error) { finish(error instanceof Error ? error : new Error(String(error))) }
    })
  })
}
