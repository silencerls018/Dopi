import type { IncomingMessage } from 'node:http'

const BODY_SIZE_LIMIT = 8 * 1024 * 1024

export function readRequestBody(req: IncomingMessage): Promise<string> {
  return new Promise((resolve, reject) => {
    if (req.destroyed || req.aborted) { reject(new Error('请求连接已关闭')); return }
    const chunks: Buffer[] = []
    let size = 0
    req.on('data', (chunk: Buffer | string) => {
      const bytes = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk)
      if (size + bytes.length > BODY_SIZE_LIMIT) {
        reject(new Error('请求体过大'))
        req.destroy()
        return
      }
      size += bytes.length
      chunks.push(bytes)
    })
    // A network chunk can end inside a UTF-8 character; decode only the complete body.
    req.once('end', () => resolve(Buffer.concat(chunks, size).toString('utf8')))
    req.once('error', reject)
    req.once('aborted', () => reject(new Error('请求连接已关闭')))
  })
}
