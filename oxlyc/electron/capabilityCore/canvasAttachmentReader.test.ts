import fs from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import { zipSync, strToU8 } from 'fflate'
import { afterEach, expect, it, vi } from 'vitest'
vi.mock('./security', () => ({ readToken: () => 'test-only-secret' }))
import { beginCanvasAssistantTurn, scopedCanvasParams, resolveCanvasAssistantAttachment, canvasAssistantHasAttachmentTools } from './canvasAssistantScope'
import { readCanvasChatAttachment, resolveAttachmentAsset, type AttachmentReaderDependencies } from './canvasAttachmentReader'
import { isCanvasAttachmentResult } from './canvasAttachmentResult'
import { CANVAS_ATTACHMENT_FILE_MAX_BYTES, CANVAS_ATTACHMENT_VIDEO_MAX_BYTES, type CanvasAssistantAttachment } from '../shared/canvasAttachments'

const cleanups: Array<() => void | Promise<void>> = []
afterEach(async () => { for (const cleanup of cleanups.splice(0).reverse()) await cleanup() })
async function fixture(fileName = 'story.sql', bytes = Buffer.from('select 1;'), agent = 'codex') {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), 'oxlyc-attachment-test-'))
  cleanups.push(() => fs.rm(root, { recursive: true, force: true }))
  const scope = { projectId: path.basename(root), canvasId: 'canvas', agent }
  const directory = path.join(root, 'assets', 'imported')
  await fs.mkdir(directory, { recursive: true })
  const file = path.join(directory, fileName)
  await fs.writeFile(file, bytes)
  const attachment: CanvasAssistantAttachment = { id: 'attached-id', fileName, kind: 'file', contentType: 'application/octet-stream',
    url: `oxlyc-local://asset/${scope.projectId}/assets/imported/${encodeURIComponent(fileName)}` }
  const release = beginCanvasAssistantTurn({ ...scope, attachments: [attachment] })
  cleanups.push(release)
  const params = (args: Record<string, unknown> = {}) => scopedCanvasParams(scope, 'canvas.attachment', { attachmentId: attachment.id, ...args })
  const deps: Partial<AttachmentReaderDependencies> = { resolve: (item, projectId) => resolveAttachmentAsset(item.url, projectId, root) }
  return { root, file, scope, attachment, release, params, deps }
}
function metadata(result: Awaited<ReturnType<typeof readCanvasChatAttachment>>) {
  const content = result.content[0]
  if (content.type !== 'text') throw new Error('Expected text metadata')
  return JSON.parse(content.text)
}

it('lists ZIP files and reads exact package entries without extracting or installing them', async () => {
  const f = await fixture('my-skill.zip', Buffer.from(zipSync({ 'package/SKILL.md': strToU8('# 我的 Skill\n正文'), 'package/references/example.txt': strToU8('参考内容') })), 'hermes')
  const list = metadata(await readCanvasChatAttachment(f.params(), f.deps))
  expect(list.files.map((row: { path: string }) => row.path)).toEqual(['package/SKILL.md', 'package/references/example.txt'])
  expect(metadata(await readCanvasChatAttachment(f.params({ archiveEntry: 'package/SKILL.md' }), f.deps))).toMatchObject({ text: '# 我的 Skill\n正文', complete: true })
  await expect(readCanvasChatAttachment(f.params({ archiveEntry: '../SKILL.md' }), f.deps)).rejects.toThrow('没有这个文件')
  expect(await fs.readdir(path.dirname(f.file))).toEqual(['my-skill.zip'])
  const expired = f.params({ archiveEntry: 'package/SKILL.md' })
  f.release()
  await expect(readCanvasChatAttachment(expired, f.deps)).rejects.toThrow('停止或过期')
})

it('pages complete UTF-8 SQL without the old 120,000-character truncation', async () => {
  const text = 'select \'原始台词\';\n'.repeat(12000), f = await fixture('story.sql', Buffer.from(text))
  let offset = 0, reconstructed = '', pages = 0
  do {
    const result = await readCanvasChatAttachment(f.params({ offset, limit: 24000 }), f.deps), body = metadata(result)
    expect(isCanvasAttachmentResult(result)).toBe(true)
    expect(body.totalCharacters).toBe(text.length)
    reconstructed += body.text; pages++
    if (body.complete) break
    expect(body.nextOffset).toBeGreaterThan(offset)
    offset = body.nextOffset
  } while (pages < 30)
  expect(reconstructed).toBe(text)
  expect(pages).toBeGreaterThan(5)
})

it('holds an immutable current-turn allow-list and rejects foreign, stale and missing attachments', async () => {
  const f = await fixture()
  f.attachment.url = 'oxlyc-local://asset/other/project.json'
  expect(metadata(await readCanvasChatAttachment(f.params(), f.deps)).text).toBe('select 1;')
  await expect(readCanvasChatAttachment(f.params({ attachmentId: 'not-attached' }), f.deps)).rejects.toThrow('本轮')
  const scoped = f.params(), current = resolveCanvasAssistantAttachment(scoped)
  f.release()
  expect(current.signal.aborted).toBe(true)
  const next = beginCanvasAssistantTurn(f.scope); cleanups.push(next)
  await expect(readCanvasChatAttachment(scoped, f.deps)).rejects.toThrow('过期')
  await expect(readCanvasChatAttachment(f.params(), f.deps)).rejects.toThrow('本轮')
})

it('does not expose attachments through an unqualified legacy scope', () => {
  const scope = { projectId: 'hermes-no-attachments', canvasId: 'c' }
  const release = beginCanvasAssistantTurn(scope); cleanups.push(release)
  expect(canvasAssistantHasAttachmentTools(scope)).toBe(false)
  expect(() => resolveCanvasAssistantAttachment(scopedCanvasParams(scope, 'canvas.attachment', { attachmentId: 'x' }))).toThrow('已授权')
})

it('rejects project metadata, cross-project paths, traversal and symlinks outside real asset buckets', async () => {
  const f = await fixture()
  await fs.writeFile(path.join(f.root, 'project.json'), 'private')
  for (const suffix of ['project.json', '.oxlyc/credentials', 'assets/imported/../project.json', 'assets/imported/%2E%2E/project.json', 'assets/imported/a%5C..%5Cproject.json']) {
    await expect(resolveAttachmentAsset(`oxlyc-local://asset/${f.scope.projectId}/${suffix}`, f.scope.projectId, f.root)).rejects.toThrow()
  }
  await expect(resolveAttachmentAsset(f.attachment.url, 'other-project', f.root)).rejects.toThrow('当前项目')
  const privateDir = path.join(f.root, 'private')
  await fs.mkdir(privateDir); await fs.writeFile(path.join(privateDir, 'secrets.txt'), 'private')
  await fs.symlink(privateDir, path.join(f.root, 'assets', 'imported', 'linked'), process.platform === 'win32' ? 'junction' : 'dir')
  await expect(resolveAttachmentAsset(`oxlyc-local://asset/${f.scope.projectId}/assets/imported/linked/secrets.txt`, f.scope.projectId, f.root)).rejects.toThrow('超出')
  const scene = path.join(f.root, 'scene1')
  await fs.mkdir(path.join(scene, 'text'), { recursive: true }); await fs.writeFile(path.join(scene, '.oxlyc-scene.json'), '{}')
  await fs.writeFile(path.join(scene, 'text', 'script.md'), 'script')
  expect(await resolveAttachmentAsset(`oxlyc-local://asset/${f.scope.projectId}/scene1/text/script.md`, f.scope.projectId, f.root)).toBe(path.join(scene, 'text', 'script.md'))
})

it('checks actual file size, not the caller declared size', async () => {
  for (const [name, max] of [['large.txt', CANVAS_ATTACHMENT_FILE_MAX_BYTES], ['large.mp4', CANVAS_ATTACHMENT_VIDEO_MAX_BYTES]] as const) {
    const f = await fixture(name)
    await fs.truncate(f.file, max + 1)
    await expect(readCanvasChatAttachment(f.params(), f.deps)).rejects.toThrow('读取上限')
  }
})

it.each(['doubao', 'doubaocli'])('returns actual previews for image-capable clients and a text error for %s', async agent => {
  const f = await fixture('image.png', Buffer.from('source-image'))
  const image = vi.fn(async () => ({ bytes: Buffer.from('jpeg-preview'), width: 1600, height: 900 }))
  const result = await readCanvasChatAttachment(f.params(), { ...f.deps, image })
  expect(result.content[1]).toEqual({ type: 'image', mimeType: 'image/jpeg', data: Buffer.from('jpeg-preview').toString('base64') })
  expect(metadata(result)).toMatchObject({ kind: 'image', width: 1600, height: 900 })
  const doubao = await fixture('doubao.png', Buffer.from('source'), agent)
  const unsupported = await readCanvasChatAttachment(doubao.params(), { ...doubao.deps, image })
  expect(unsupported.isError).toBe(true); expect(unsupported.content).toHaveLength(1)
  expect(metadata(unsupported).error).toContain('不能声称已看过')
  expect(image).toHaveBeenCalledTimes(1)
})

it('returns metadata first, samples only the requested time and rejects out-of-range frames', async () => {
  const f = await fixture('clip.mp4'), frame = vi.fn(async () => Buffer.from('frame'))
  const deps = { ...f.deps, frame, probe: vi.fn(async () => ({ kind: 'video' as const, durationSeconds: 5, width: 320, height: 180, hasAudio: true })) }
  const first = metadata(await readCanvasChatAttachment(f.params(), deps))
  expect(first.scope).toContain('没有读取音轨'); expect(frame).not.toHaveBeenCalled()
  const result = await readCanvasChatAttachment(f.params({ timeSeconds: 2.5 }), deps)
  expect(metadata(result).sampledAtSeconds).toBe(2.5)
  expect(frame).toHaveBeenCalledWith(f.file, 2.5, expect.any(AbortSignal))
  expect(result.content[1].type).toBe('image')
  await expect(readCanvasChatAttachment(f.params({ timeSeconds: 5 }), deps)).rejects.toThrow('时长范围')
})

it('aborts an in-flight frame and rejects a late result even when a worker ignores cancellation', async () => {
  const f = await fixture('clip.mp4')
  let resolveFrame!: (value: Buffer) => void, frameSignal!: AbortSignal
  const pending = readCanvasChatAttachment(f.params({ timeSeconds: 0 }), { ...f.deps,
    probe: async () => ({ kind: 'video', durationSeconds: 2, hasAudio: false }),
    frame: async (_file, _time, signal) => { frameSignal = signal; return new Promise(resolve => { resolveFrame = resolve }) },
  })
  await vi.waitFor(() => expect(resolveFrame).toBeTypeOf('function'))
  f.release(); expect(frameSignal.aborted).toBe(true)
  resolveFrame(Buffer.from('late image'))
  await expect(pending).rejects.toThrow('过期')
})

it('reports scanned PDF, invalid UTF-8/NUL text and old DOC honestly', async () => {
  const pdf = await fixture('scan.pdf')
  expect(metadata(await readCanvasChatAttachment(pdf.params(), { ...pdf.deps, extract: async () => '' })).note).toContain('没有 OCR')
  for (const [name, bytes] of [['old.doc', Buffer.from('doc')], ['binary.sql', Buffer.from([0, 65])], ['encoding.md', Buffer.from([0xff, 0xff])]] as const) {
    const f = await fixture(name, bytes)
    expect((await readCanvasChatAttachment(f.params(), f.deps)).isError).toBe(true)
  }
})
