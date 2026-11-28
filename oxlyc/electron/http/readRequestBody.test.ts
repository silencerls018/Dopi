import type { IncomingMessage } from 'node:http'
import { PassThrough } from 'node:stream'
import { describe, expect, it } from 'vitest'
import { readRequestBody } from './readRequestBody'

function requestStream() {
  const stream = new PassThrough()
  return { stream, result: readRequestBody(stream as unknown as IncomingMessage) }
}

describe('HTTP request body', () => {
  it('preserves Chinese and emoji at every possible network chunk boundary', async () => {
    const text = JSON.stringify({ message: '中文🙂', nested: { name: '测试' } })
    const bytes = Buffer.from(text)
    for (let split = 1; split < bytes.length; split++) {
      const { stream, result } = requestStream()
      stream.write(bytes.subarray(0, split))
      stream.end(bytes.subarray(split))
      expect(await result).toBe(text)
    }
  })

  it('accepts an empty body', async () => {
    const { stream, result } = requestStream()
    stream.end()
    expect(await result).toBe('')
  })

  it('accepts exactly 8 MiB', async () => {
    const { stream, result } = requestStream()
    stream.end(Buffer.alloc(8 * 1024 * 1024, 'a'))
    expect((await result).length).toBe(8 * 1024 * 1024)
  })

  it('rejects the first byte over 8 MiB and destroys the request', async () => {
    const { stream, result } = requestStream()
    const rejected = expect(result).rejects.toThrow('请求体过大')
    stream.write(Buffer.alloc(8 * 1024 * 1024, 'a'))
    stream.end(Buffer.from('b'))
    await rejected
    expect(stream.destroyed).toBe(true)
  })

  it('propagates a request stream error', async () => {
    const { stream, result } = requestStream()
    const error = new Error('connection interrupted')
    const rejected = expect(result).rejects.toBe(error)
    stream.destroy(error)
    await rejected
  })
})
