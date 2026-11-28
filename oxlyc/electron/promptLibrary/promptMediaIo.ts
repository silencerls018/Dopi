import crypto from 'node:crypto'
import fs from 'node:fs'

export const PROMPT_MEDIA_LIMIT = 512 * 1024 * 1024

/** Hash bounded chunks so large videos never monopolize Electron's main loop
 * or allocate a whole-file Buffer. Process one file at a time in sync callers. */
export async function hashPromptMedia(file: string): Promise<{ bytes: number; sha256: string }> {
  const stat = await fs.promises.stat(file)
  if (!stat.isFile() || !stat.size || stat.size > PROMPT_MEDIA_LIMIT) throw new Error('媒体为空或超过 512 MiB。')
  const hash = crypto.createHash('sha256')
  let bytes = 0
  for await (const chunk of fs.createReadStream(file, { highWaterMark: 256 * 1024 })) {
    bytes += chunk.length
    if (bytes > PROMPT_MEDIA_LIMIT) throw new Error('媒体超过 512 MiB。')
    hash.update(chunk)
  }
  if (bytes !== stat.size) throw new Error('媒体读取期间发生变化，请重试。')
  return { bytes, sha256: hash.digest('hex') }
}

export async function verifyPromptMedia(file: string, expected: { bytes: number; sha256: string }): Promise<void> {
  const actual = await hashPromptMedia(file)
  if (actual.bytes !== expected.bytes || actual.sha256 !== expected.sha256) throw new Error('共享提示词媒体文件损坏，未更改提示词库。')
}
