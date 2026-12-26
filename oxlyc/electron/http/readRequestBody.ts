import type { IncomingMessage } from 'node:http'
import { isUtf8 } from 'node:buffer'

const BODY_SIZE_LIMIT = 8 * 1024 * 1024

export class RequestTooLargeError extends Error {
  constructor() { super('请求体过大') }
}

export class InvalidRequestEncodingError extends Error {
  constructor() { super('请求体必须是有效的 UTF-8') }
}

/** HTTP handlers opting into graceful overflow must reply 413 with Connection: close. */
export function readRequestBody(req: IncomingMessage, options?: { replyOnOverflow?: boolean; strictUtf8?: boolean }): Promise<string> {
  return new Promise((resolve, reject) => {
    if (req.destroyed || req.aborted) { reject(new Error('请求连接已关闭')); return }
    const chunks: Buffer[] = []
    let size = 0
    let overflow = false
    req.on('data', (chunk: Buffer | string) => {
      if (overflow) return
      const bytes = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk)
      if (size + bytes.length > BODY_SIZE_LIMIT) {
        overflow = true
        chunks.length = 0
        reject(new RequestTooLargeError())
        if (!options?.replyOnOverflow) req.destroy()
        return
      }
      size += bytes.length
      chunks.push(bytes)
    })
    // A network chunk can end inside a UTF-8 character; decode only the complete body.
    req.once('end', () => {
      if (overflow) return
      const data = Buffer.concat(chunks, size)
      if (options?.strictUtf8 && !isUtf8(data)) reject(new InvalidRequestEncodingError())
      else resolve(data.toString('utf8'))
    })
    req.once('error', reject)
    req.once('aborted', () => reject(new Error('请求连接已关闭')))
  })
}
