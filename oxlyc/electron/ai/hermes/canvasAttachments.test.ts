import fs from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import { strToU8, zipSync } from 'fflate'
import { expect, it, vi } from 'vitest'
import { hermesCanvasAttachmentContent, prepareHermesCanvasAttachments } from './canvasAttachments'
import { beginCanvasAssistantTurn, canvasAssistantHasAttachmentTools, resolveCanvasAssistantAttachment, scopedCanvasParams } from '../../capabilityCore/canvasAssistantScope'
import { HermesClient } from './client'
import { runHermesAgentTurn } from './agentRuntime'
import type { AttachmentReaderDependencies } from '../../capabilityCore/canvasAttachmentReader'
import { readCanvasChatAttachment } from '../../capabilityCore/canvasAttachmentReader'

vi.mock('./projectBoardBinding', () => ({ persistProjectBoardBinding: vi.fn() }))

const scope = { projectId: 'hermes-files-test', canvasId: 'c', attachmentReader: 'hermes' as const }
const input = [{ id: 'upload', url: `oxlyc-local://asset/${scope.projectId}/assets/imported/script.md`, fileName: 'script.md', contentType: 'text/markdown', kind: 'file' as const }]

it('rotates opaque handles on every turn, including resending the same file', () => {
  const first = prepareHermesCanvasAttachments(input, scope.projectId, scope.canvasId)
  const second = prepareHermesCanvasAttachments(input, scope.projectId, scope.canvasId)
  expect(first[0].id).not.toBe(input[0].id); expect(second[0].id).not.toBe(first[0].id)
  expect(first[0].url).toBe(input[0].url)
  expect(canvasAssistantHasAttachmentTools(scope)).toBe(true)
  const release = beginCanvasAssistantTurn({ ...scope, agent: 'hermes', attachments: first })
  const params = scopedCanvasParams(scope, 'canvas.attachment', { attachmentId: first[0].id })
  expect(resolveCanvasAssistantAttachment(params).attachment).toEqual(first[0]); release()
  const next = beginCanvasAssistantTurn({ ...scope, agent: 'hermes', attachments: second })
  try {
    expect(() => resolveCanvasAssistantAttachment(params)).toThrow('过期')
    expect(() => resolveCanvasAssistantAttachment(scopedCanvasParams(scope, 'canvas.attachment', { attachmentId: first[0].id }))).toThrow('本轮')
    expect(resolveCanvasAssistantAttachment(scopedCanvasParams(scope, 'canvas.attachment', { attachmentId: second[0].id })).agent).toBe('hermes')
  } finally { next() }
})

it('rejects foreign assets and node sources without widening the profile capability to native turns', () => {
  expect(() => prepareHermesCanvasAttachments([{ ...input[0], url: 'oxlyc-local://asset/other/assets/imported/x.md' }], scope.projectId, scope.canvasId)).toThrow('当前项目')
  expect(() => prepareHermesCanvasAttachments([{ ...input[0], source: { projectId: scope.projectId, canvasId: 'other', nodeId: 'n' } }], scope.projectId, scope.canvasId)).toThrow('当前项目')
  const release = beginCanvasAssistantTurn({ ...scope, agent: 'codex', attachments: input })
  try {
    expect(canvasAssistantHasAttachmentTools(scope)).toBe(false)
    expect(() => scopedCanvasParams(scope, 'canvas.attachment', { attachmentId: input[0].id })).toThrow('Hermes')
  } finally { release() }
})

async function mediaFixture(fileName = 'reference.png', bytes = Buffer.from('image bytes')) {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), 'hermes-preview-'))
  const file = path.join(root, fileName)
  await fs.writeFile(file, bytes)
  const attachments = prepareHermesCanvasAttachments([{ ...input[0], fileName, contentType: 'application/octet-stream' }], scope.projectId, scope.canvasId)
  const release = beginCanvasAssistantTurn({ ...scope, agent: 'hermes', attachments })
  const preview = Buffer.from('trusted JPEG preview')
  const deps: Partial<AttachmentReaderDependencies> = { resolve: async () => file,
    image: async () => ({ bytes: preview, width: 20, height: 10 }),
    probe: async () => ({ kind: 'video', durationSeconds: 5 }), frame: vi.fn(async () => preview) }
  return { attachments, preview, deps, release, cleanup: async () => { release(); await fs.rm(root, { recursive: true, force: true }) } }
}

it('delivers leased image bytes as native multimodal user input, retaining the selected model and session', async () => {
  const f = await mediaFixture()
  try {
    const attachmentContent = await hermesCanvasAttachmentContent(f.attachments, scope, f.deps)
    const fetchImpl = vi.fn<typeof fetch>().mockResolvedValue(new Response(JSON.stringify({ run_id: 'run_preview', status: 'started' }), { headers: { 'content-type': 'application/json' } }))
    const client = new HermesClient({ apiKey: 'test-only', fetchImpl })
    await runHermesAgentTurn({ startRun: client.startRun.bind(client),
      streamRun: async () => ({ object: 'hermes.run', runId: 'run_preview', status: 'completed', output: 'ok' }),
      stopRun: vi.fn() }, { prompt: '描述这张图片', attachmentContent, sessionId: 'canvas-thread', sessionKey: 'canvas-thread', model: 'selected-model' }, { emit: () => {} })
    const body = JSON.parse(String(fetchImpl.mock.calls[0][1]?.body))
    expect(body).toMatchObject({ model: 'selected-model', session_id: 'canvas-thread', input: [{ role: 'user', content: [
      { type: 'text', text: '描述这张图片' }, { type: 'text', text: expect.stringContaining(f.attachments[0].id) },
      { type: 'text', text: expect.stringContaining('"kind":"image"') },
      { type: 'image_url', image_url: { url: `data:image/jpeg;base64,${f.preview.toString('base64')}` } },
    ] }] })
    expect(body.instructions).toBeUndefined()
    expect(JSON.stringify(body)).not.toContain('MEDIA:')
  } finally { await f.cleanup() }
})

it('provides only an explicitly labelled initial video frame', async () => {
  const f = await mediaFixture('clip.mp4')
  try {
    const content = await hermesCanvasAttachmentContent(f.attachments, scope, f.deps)
    expect(content).toHaveLength(3)
    expect(JSON.parse((content[1] as { text: string }).text)).toMatchObject({ kind: 'video_frame', sampledAtSeconds: 0, scope: expect.stringContaining('没有读取音轨') })
    expect(f.deps.frame).toHaveBeenCalledWith(expect.any(String), 0, expect.any(AbortSignal))
  } finally { await f.cleanup() }
})

it('previews only static webpage text in Hermes when the OS omits the MIME type', async () => {
  const f = await mediaFixture('示例.xhtml', Buffer.from('<html><body><script>unsafe()</script><p>镜头一</p><p>镜头二</p></body></html>'))
  try {
    const content = await hermesCanvasAttachmentContent(f.attachments, scope, f.deps)
    expect(content).toHaveLength(2)
    expect(JSON.parse((content[1] as { text: string }).text)).toMatchObject({ kind: 'document', text: '镜头一\n镜头二', complete: true })
    expect(JSON.stringify(content)).not.toContain('unsafe')
  } finally { await f.cleanup() }
})

it('previews full SRT cues in the Hermes user message and points follow-ups to the original', async () => {
  const source = '1\r\n00:00:12,166 --> 00:00:13,866\r\nHello.\r\n\r\n2\r\n00:00:14,533 --> 00:00:16,933\r\nWorld.\r\n'
  const f = await mediaFixture('台词(1).srt', Buffer.from(source))
  try {
    const content = await hermesCanvasAttachmentContent(f.attachments, scope, f.deps)
    expect(JSON.parse((content[1] as { text: string }).text)).toMatchObject({ kind: 'document', text: source, complete: true })
    const [prior] = await hermesCanvasAttachmentContent([], scope, f.deps, true, f.attachments)
    expect(prior).toMatchObject({ type: 'text', text: expect.stringContaining('从 offset 0 重新读取字幕和时间码') })
  } finally { await f.cleanup() }
})

it('sends a bounded first DOCX page and continues from its exact leased offset', async () => {
  const story = '门卫：请开门。\n'.repeat(1500) + '剧情结尾。'
  const bytes = Buffer.from(zipSync({
    '[Content_Types].xml': strToU8('<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Override PartName="/word/document.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml"/></Types>'),
    '_rels/.rels': strToU8('<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="r1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="word/document.xml"/></Relationships>'),
    'word/document.xml': strToU8('<w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"><w:body><w:p><w:r><w:t>' + story + '</w:t></w:r></w:p></w:body></w:document>'),
  }))
  const f = await mediaFixture('新剧本.docx', bytes)
  try {
    const content = await hermesCanvasAttachmentContent(f.attachments, scope, f.deps)
    expect(content).toHaveLength(2)
    const first = JSON.parse((content[1] as {text:string}).text)
    expect(first).toMatchObject({ kind:'document', offset:0, complete:false, nextOffset:8000, attachmentId:f.attachments[0].id, text:story.slice(0,8000) })
    const second = await readCanvasChatAttachment(scopedCanvasParams(scope, 'canvas.attachment', {
      attachmentId:first.attachmentId,offset:first.nextOffset,
    }), f.deps)
    const last = JSON.parse((second.content[0] as {text:string}).text)
    expect(last.complete).toBe(true)
    expect((first.text + last.text).trim()).toBe(story)
  } finally { await f.cleanup() }
})

it('rejects cancellation during preview preparation and oversized input instead of silently dropping pictures', async () => {
  const f = await mediaFixture()
  try {
    await expect(hermesCanvasAttachmentContent([f.attachments[0], f.attachments[0]], scope, {
      ...f.deps, image: async () => ({ bytes: Buffer.alloc(4 * 1024 * 1024), width: 1600, height: 1600 }),
    })).rejects.toThrow('分批发送')
    await expect(hermesCanvasAttachmentContent(f.attachments, scope, { ...f.deps,
      image: async () => { f.release(); return { bytes: f.preview, width: 20, height: 10 } },
    })).rejects.toThrow('过期')
  } finally { await f.cleanup() }
})
