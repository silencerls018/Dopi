import fs from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import { zipSync, strToU8 } from 'fflate'
import { afterEach, expect, it, vi } from 'vitest'
vi.mock('./security', () => ({ readToken: () => 'test-only-secret' }))
import { beginCanvasAssistantTurn, scopedCanvasParams, resolveCanvasAssistantAttachment, canvasAssistantHasAttachmentTools } from './canvasAssistantScope'
import { readCanvasAnalysisAttachment, readCanvasChatAttachment, resolveAttachmentAsset, type AttachmentReaderDependencies } from './canvasAttachmentReader'
import { isCanvasAttachmentResult } from './canvasAttachmentResult'
import { preparePriorCanvasDocuments, priorCanvasDocuments } from '../shared/canvasAttachments'
import { CANVAS_ATTACHMENT_FILE_MAX_BYTES, CANVAS_ATTACHMENT_VIDEO_MAX_BYTES, type CanvasAssistantAttachment } from '../shared/canvasAttachments'
import { createMediaKey, indexMedia } from '../assets/managedMedia'
import { buildOxlycLocalAssetUrl } from '../shared/oxlycLocalAssetUrl'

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

it('reads a screenplay attachment as ordered dialogue in both chat and asset analysis', async () => {
  const f = await fixture('场次.fdx', Buffer.from('<FinalDraft><Content><Paragraph Type="Action"><Text>铜钥匙</Text></Paragraph></Content></FinalDraft>'))
  const chat = metadata(await readCanvasChatAttachment(f.params(), f.deps))
  expect(chat).toMatchObject({ kind: 'document', complete: true, text: '铜钥匙' })
  const analysis = await readCanvasAnalysisAttachment(f.params(), f.deps.resolve)
  expect(analysis.script).toEqual(chat.text)
})

it('binds the complete DOCX from the current or prior chat lease and invalidates it on stop', async () => {
  const story = '第一场。' + '场内原文。'.repeat(27_000) + '最后一行。'
  const bytes = zipSync({
    '[Content_Types].xml': strToU8('<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Override PartName="/word/document.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml"/></Types>'),
    '_rels/.rels': strToU8('<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="r1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="word/document.xml"/></Relationships>'),
    'word/document.xml': strToU8('<w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"><w:body><w:p><w:r><w:t>' + story + '</w:t></w:r></w:p></w:body></w:document>'),
  })
  const f = await fixture('01.docx', Buffer.from(bytes))
  const current = await readCanvasAnalysisAttachment(f.params(), f.deps.resolve)
  expect(current.script.trim()).toBe(story)
  f.release()
  expect(current.assertActive).toThrow('过期')
  const documents = preparePriorCanvasDocuments([f.attachment], f.scope.projectId, f.scope.canvasId)
  const release = beginCanvasAssistantTurn({ ...f.scope, priorDocuments: documents })
  cleanups.push(release)
  await expect(readCanvasAnalysisAttachment(f.params(), f.deps.resolve)).rejects.toThrow('本轮')
  const args = f.params({ attachmentId: documents[0].id })
  const prior = await readCanvasAnalysisAttachment(args, f.deps.resolve)
  expect(prior).toMatchObject({ title: '01.docx', attachmentUrl: current.attachmentUrl, script: current.script })
  await expect(readCanvasAnalysisAttachment(args, async () => { release(); return f.file })).rejects.toThrow('过期')
})

it('uses the same ordered static HTML for paginated chat reads, history and full drama analysis', async () => {
  const html = [
    '<!doctype html><html><head><title>标题</title><style>.a{display:block}</style></head><body>',
    '<script>fetch("https://example.invalid/secret")</script><p>1. <b>海边</b> &amp; 松林<br>顺光</p>',
    '<img src="https://example.invalid/x"><iframe src="https://example.invalid/">嵌入文字</iframe>',
    '<p hidden>隐藏内容</p><div style="display: none;">无效提示</div><template>模板</template>',
    '<textarea>2. 雨后街道</textarea><pre>3. 长镜头</pre></body></html>',
  ].join('')
  const f = await fixture('提示词.HTML', Buffer.from(html))
  const first = metadata(await readCanvasChatAttachment(f.params({ limit: 5 }), f.deps))
  expect(first).toMatchObject({ kind: 'document', complete: false, nextOffset: 5, note: expect.stringContaining('静态正文') })
  const next = metadata(await readCanvasChatAttachment(f.params({ offset: first.nextOffset }), f.deps))
  const expected = '1. 海边 & 松林\n顺光\n2. 雨后街道\n3. 长镜头'
  expect(first.text + next.text).toBe(expected)
  expect(next.complete).toBe(true)
  expect((await readCanvasAnalysisAttachment(f.params(), f.deps.resolve)).script).toBe(expected)
  const prior = preparePriorCanvasDocuments([f.attachment], f.scope.projectId, f.scope.canvasId)
  expect(prior[0]).toMatchObject({ fileName: f.attachment.fileName, url: f.attachment.url })
})

it('handles MIME-only HTML for text clients and extracts saved fragments in reading order', async () => {
  const f = await fixture('prompts', Buffer.from('<p>甲</p><p>乙</p>'), 'doubao')
  f.release()
  cleanups.push(beginCanvasAssistantTurn({ ...f.scope, attachments: [{ ...f.attachment, contentType: 'text/html; charset=utf-8' }] }))
  expect(metadata(await readCanvasChatAttachment(f.params(), f.deps)).text).toBe('甲\n乙')
  expect((await readCanvasAnalysisAttachment(f.params(), f.deps.resolve)).script).toBe('甲\n乙')
})

it('reads plain scripts with the same Windows encodings in chat and whole-script analysis', async () => {
  for (const [name, bytes] of [
    ['提示词.txt', Buffer.from([0xd6, 0xd0, 0xce, 0xc4])],
    ['prompt.fountain', Buffer.from('\ufeff中文', 'utf16le')],
    ['prompt.screenplay', Buffer.from('中文')],
  ] as const) {
    const f = await fixture(name, bytes)
    expect(metadata(await readCanvasChatAttachment(f.params(), f.deps)).text).toBe('中文')
    expect((await readCanvasAnalysisAttachment(f.params(), f.deps.resolve)).script).toBe('中文')
  }
})

it.each([
  ['SRT', '1\r\n00:00:12,166 --> 00:00:13,866\r\n<i>第一句</i>\r\n\r\n2\r\n00:00:14,533 --> 00:00:16,933\r\n第二句\r\n', '第一句\n第二句\n'],
  ['vtt', 'WEBVTT\n\nNOTE 说明\n\ncue-4\n00:12.166 --> 00:13.866 line:1\n<v 林>第一句</v>', '第一句'],
  ['ass', '[Events]\nFormat: Start, End, Text\nDialogue: 0:00:12.16,0:00:13.86,{\\i1}第一句\\N第二句', '第一句\n第二句'],
  ['ssa', '[Events]\nFormat: Start,End,Text\nDialogue: 0:00:12.16,0:00:13.86,Hello, world', 'Hello, world'],
])('preserves the entire .%s subtitle through chat pages, but only dialogue for breakdown', async (ext, source, dialogue) => {
  const f = await fixture('字幕.' + ext, Buffer.from('\ufeff' + source, 'utf16le'))
  const first = metadata(await readCanvasChatAttachment(f.params({ limit: 15 }), f.deps))
  expect(first).toMatchObject({ kind: 'document', nextOffset: 15, totalCharacters: source.length, complete: false })
  const rest = metadata(await readCanvasChatAttachment(f.params({ offset: first.nextOffset }), f.deps))
  expect(first.text + rest.text).toBe(source)
  expect(rest.complete).toBe(true)
  expect((await readCanvasAnalysisAttachment(f.params(), f.deps.resolve)).script).toBe(dialogue)
})

it('reads the original timecodes through a fresh handle after a subtitle turn', async () => {
  const source = '1\r\n00:00:01,000 --> 00:00:02,000\r\n'
  const f = await fixture('校对.srt', Buffer.concat([Buffer.from(source), Buffer.from([0xd6, 0xd0, 0xce, 0xc4])]), 'hermes')
  f.release()
  const priorDocuments = preparePriorCanvasDocuments([f.attachment], f.scope.projectId, f.scope.canvasId)
  cleanups.push(beginCanvasAssistantTurn({ ...f.scope, priorDocuments }))
  const result = await readCanvasChatAttachment(f.params({ attachmentId: priorDocuments[0].id }), f.deps)
  expect(metadata(result)).toMatchObject({ text: source + '中文', complete: true })
  await expect(readCanvasChatAttachment(f.params(), f.deps)).rejects.toThrow('本轮')
})

it('keeps malformed subtitles readable for repair without inventing missing cues, even inside an archive', async () => {
  const source = 'NOTE 时间码缺失\r\n只有这句台词。\r\n'
  const archiveEntry = 'notes/dialog.srt'
  const zip = zipSync({ [archiveEntry]: Buffer.from('\ufeff' + source, 'utf16le') })
  const f = await fixture('subtitle.zip', Buffer.from(zip), 'hermes')
  const result = metadata(await readCanvasChatAttachment(f.params({ archiveEntry }), f.deps))
  expect(result).toMatchObject({ archiveEntry, text: source, complete: true })
})

it.each(['<script>const secret = 1</script>', '<!ENTITY secret SYSTEM "file:///invalid"><p>&secret;</p>'])(
  'reports empty or unsafe HTML without falling back to raw code or markup', async html => {
    const f = await fixture('page.htm', Buffer.from(html))
    const result = await readCanvasChatAttachment(f.params(), f.deps)
    expect(result.isError).toBe(true)
    const body = metadata(result)
    expect(body.error).toContain('网页')
    expect(body.text).toBeUndefined()
    expect(JSON.stringify(body)).not.toContain('secret')
  },
)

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

it.each(['hermes', 'workbuddy'])('resumes two earlier Markdown documents independently in a follow-up from %s', async agent => {
  const f = await fixture('N05.md', Buffer.from('N05 上半场\nN06 调度'), agent)
  const second = { ...f.attachment, id: 'notes', fileName: '附记.md', url: f.attachment.url.replace('N05.md', 'notes.md') }
  await fs.writeFile(path.join(path.dirname(f.file), 'notes.md'), '另一个文档')
  const firstPage = metadata(await readCanvasChatAttachment(f.params({ limit: 8 }), f.deps))
  expect(firstPage.complete).toBe(false)
  f.release()
  const history = [{ role: 'user', attachments: [second, f.attachment] }, { role: 'assistant', attachments: [second] },
    { role: 'user', attachments: [f.attachment, { ...second, id: 'foreign', source: { projectId: f.scope.projectId, canvasId: 'other', nodeId: '1' } }] }]
  const previous = priorCanvasDocuments(history, [], f.scope.projectId, f.scope.canvasId)
  expect(previous.map(file => file.id)).toEqual([f.attachment.id, second.id])
  expect(priorCanvasDocuments(history, [f.attachment], f.scope.projectId, f.scope.canvasId).map(file => file.id)).toEqual([second.id])
  expect(priorCanvasDocuments(history, [], 'other-project', f.scope.canvasId)).toEqual([])
  const docs = preparePriorCanvasDocuments(previous, f.scope.projectId, f.scope.canvasId)
  const original = { ...f.scope, threadId: 'original' }, other = { ...f.scope, threadId: 'another' }
  const params = (args: Record<string, unknown>) => scopedCanvasParams(original, 'canvas.attachment', args)
  const end = beginCanvasAssistantTurn({ ...original, priorDocuments: docs })
  cleanups.push(end)
  expect(firstPage.text + metadata(await readCanvasChatAttachment(params({ attachmentId: docs[0].id, offset: firstPage.nextOffset }), f.deps)).text)
    .toBe('N05 上半场\nN06 调度')
  expect(metadata(await readCanvasChatAttachment(params({ attachmentId: docs[1].id }), f.deps)).text).toBe('另一个文档')
  expect(() => resolveCanvasAssistantAttachment(params({ attachmentId: docs[0].id }))).toThrow('本轮')
  cleanups.push(beginCanvasAssistantTurn(other))
  await expect(readCanvasChatAttachment(scopedCanvasParams(other, 'canvas.attachment', { attachmentId: docs[0].id }), f.deps)).rejects.toThrow('本轮')
})

it('does not expose attachments through an unqualified legacy scope', () => {
  const scope = { projectId: 'hermes-no-attachments', canvasId: 'c' }
  const release = beginCanvasAssistantTurn(scope); cleanups.push(release)
  expect(canvasAssistantHasAttachmentTools(scope)).toBe(false)
  expect(() => resolveCanvasAssistantAttachment(scopedCanvasParams(scope, 'canvas.attachment', { attachmentId: 'x' }))).toThrow('已授权')
})

it.each([
  { folder: '素材/未分类', legacy: false },
  { folder: '成果/第一场/图片', legacy: true },
])('reads an indexed attachment from $folder after the file moves', async ({ folder, legacy }) => {
  const bytes = Buffer.from('reference image')
  const f = await fixture('reference.png', bytes)
  const key = legacy ? 'assets/imported/reference.png' : createMediaKey(f.file)
  const directory = path.join(f.root, folder), file = path.join(directory, '人物参考.png')
  await fs.mkdir(directory, { recursive: true })
  await fs.rename(f.file, file)
  await fs.writeFile(file + '.meta', JSON.stringify({ kind: 'image', mediaKey: key }))
  indexMedia(f.root, key, file)
  const url = buildOxlycLocalAssetUrl(f.scope.projectId, key)
  const resolved = await resolveAttachmentAsset(url, f.scope.projectId, f.root)
  expect(await fs.readFile(resolved)).toEqual(bytes)
  await fs.writeFile(file + '.meta', JSON.stringify({ kind: 'image', mediaKey: createMediaKey(file) }))
  await expect(resolveAttachmentAsset(url, f.scope.projectId, f.root)).rejects.toThrow()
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
