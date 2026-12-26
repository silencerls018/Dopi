import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { zipSync } from 'fflate'
import { expect, it, vi } from 'vitest'
import { CANVAS_CHAT_ATTACHMENT_TOOL, preparePriorCanvasDocuments, type CanvasAssistantAttachment } from '../shared/canvasAttachments'
import { CANVAS_INTENT_TOOL } from '../shared/canvasRequestIntent'
import { DRAMA_ANALYSIS_TOOL } from '../shared/dramaAnalysisTool'
import type { CanvasChatActivity } from '../shared/canvasChat'
import type { McpHttpServerHandle } from './mcpHttpServer'

vi.mock('electron', () => ({
  app: { getPath: () => process.env.OXLYC_SETTINGS_DIR, getAppPath: () => process.cwd() },
  session: { defaultSession: {} },
}))
vi.mock('../systemProxy', () => ({ applySystemProxy: vi.fn(async () => {}) }))
vi.mock('./lockfile', () => ({
  readLiveInstance: () => null,
  writeMcpPort: () => undefined,
  readMcpPort: vi.fn(() => null),
}))

function saveWord(root: string, projectId: string, id: string, fileName: string, lines: string[]): CanvasAssistantAttachment {
  const paragraphs = lines.map(line => '<w:p><w:r><w:t>' + line + '</w:t></w:r></w:p>').join('')
  const bytes = zipSync({
    '[Content_Types].xml': Buffer.from('<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Override PartName="/word/document.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml"/></Types>'),
    '_rels/.rels': Buffer.from('<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="r1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="word/document.xml"/></Relationships>'),
    'word/document.xml': Buffer.from('<w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"><w:body>' + paragraphs + '</w:body></w:document>'),
  })
  const media = path.join(root, 'assets', 'imported')
  fs.mkdirSync(media, { recursive: true })
  fs.writeFileSync(path.join(media, id + '.docx'), bytes)
  return {
    id, fileName, sizeBytes: bytes.length, kind: 'file',
    contentType: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
    url: 'oxlyc-local://asset/' + projectId + '/assets/imported/' + id + '.docx',
  }
}

it.each([false, true])('reads two Word files in independent Dopi chat and starts only the confirmed script (old project text: %s)', async oldText => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'dopi-direct-script-'))
  for (const key of ['PROJECTS', 'SETTINGS', 'CAPABILITY']) vi.stubEnv('OXLYC_' + key + '_DIR', path.join(tmp, key))
  let release: (() => void) | undefined
  let server: McpHttpServerHandle | undefined
  try {
    const { createNamedProject } = await import('./core')
    const { projectDirById } = await import('../projects/repository')
    const { beginCanvasAssistantTurn } = await import('./canvasAssistantScope')
    const { createCanvasMcpClient } = await import('../ai/nativeCanvas/mcpClient')
    const { providerCanvasTools } = await import('../ai/nativeCanvas/providerCanvasTools')
    const { ensureToken } = await import('./security')
    const { startMcpHttpServer } = await import('./mcpHttpServer')
    const { readMcpPort } = await import('./lockfile')
    const { id: projectId } = createNamedProject('文档续读')
    const projectRoot = projectDirById(projectId)!
    const scope = { projectId, canvasId: 'main', threadId: 'direct-document' }
    if (oldText) {
      const file = path.join(projectRoot, '.oxlyc', 'project.json')
      const saved = JSON.parse(fs.readFileSync(file, 'utf8'))
      saved.payload.workbenchDocument = { title: '旧剧本', contentJson: { type: 'doc', content:
        ['SC01 码头 夜 外', '渔船靠岸。'].map(text => ({ type: 'paragraph', content: [{ type: 'text', text }] })) } }
      fs.writeFileSync(file, JSON.stringify(saved))
      const { selectAnalysisSource } = await import('../dramaAssets/analysisSource')
      expect(selectAnalysisSource(projectRoot, projectId, {})).toMatchObject({ script: expect.stringContaining('渔船靠岸') })
    }
    const files = [
      saveWord(projectRoot, projectId, 'plan', '视觉开发方案.docx', ['开发方案', '服装采用深蓝色。']),
      saveWord(projectRoot, projectId, 'script', '分场剧本.docx', ['SC01 候车室 夜 内', '雨打在站牌上。']),
    ]
    ensureToken()
    server = await startMcpHttpServer()
    vi.mocked(readMcpPort).mockReturnValue(server.port)
    const events: CanvasChatActivity[] = []
    const begin = (message: string, documents: CanvasAssistantAttachment[], independent = false) => {
      release?.()
      const input = { ...scope, projectRoot, message, skills: [], signal: new AbortController().signal,
        ...(independent ? { attachments: documents, assetFeedback: 'independent' as const } : { priorDocuments: documents }),
        onEvent: () => {}, onApproval: async () => false }
      release = beginCanvasAssistantTurn({ ...input, agent: 'dopi' }, activity => events.push(activity))
      const { client } = providerCanvasTools(input, () => createCanvasMcpClient(scope, input.signal))
      return async (name: string, args: Record<string, unknown>) => {
        const result = await client.callTool('oxlyc_canvas_run', { name, arguments: args })
        const body = result.content?.[0]?.text
        expect(result.isError, body).not.toBe(true)
        if (!body) throw new Error('画布操作缺少回执')
        return JSON.parse(body)
      }
    }
    const read = begin('请查看这些附件。', files, true)
    for (const [index, expected] of ['服装采用深蓝色', '雨打在站牌上'].entries()) {
      const page = await read(CANVAS_CHAT_ATTACHMENT_TOOL, { attachmentId: files[index].id })
      expect(page).toMatchObject({ kind: 'document', text: expect.stringContaining(expected) })
    }
    expect(events.filter(e => e.toolName === CANVAS_CHAT_ATTACHMENT_TOOL && e.status === 'done')).toHaveLength(2)

    const analyze = async (message: string, prior: CanvasAssistantAttachment[]) => {
      const run = begin(message, prior)
      const review = await run(CANVAS_INTENT_TOOL, { userQuote: message, target: '附件剧本', effects: ['edit'] })
      expect(review.status).toBe('ready')
      return run(DRAMA_ANALYSIS_TOOL, { action: 'start' })
    }
    const reviewed = preparePriorCanvasDocuments(files, projectId, scope.canvasId)
    const question = await analyze('现在开始拆资产', reviewed)
    expect(question).toMatchObject({ status: 'source_required',
      sources: reviewed.map(file => ({ title: file.fileName, attachmentId: file.id })) })
    expect(question.taskId).toBeUndefined()
    expect(fs.existsSync(path.join(projectRoot, '.oxlyc', 'drama-analysis'))).toBe(false)

    const renewed = preparePriorCanvasDocuments(files, projectId, scope.canvasId)
    expect(renewed[1].id).not.toBe(reviewed[1].id)
    const job = await analyze('第二份', renewed)
    expect(job).toMatchObject({ status: 'collecting', mode: 'analysis', total: 1,
      nextUnit: { text: expect.stringContaining('雨打在站牌上') } })
    expect(job.nextUnit.text).not.toMatch(/服装采用深蓝色|渔船靠岸/u)
    expect(events).toContainEqual(expect.objectContaining({ toolName: DRAMA_ANALYSIS_TOOL, status: 'done', dramaTaskId: job.taskId }))
    expect(events.some(e => e.status === 'error' || e.dramaPublished)).toBe(false)
  } finally {
    release?.()
    await server?.close()
    vi.unstubAllEnvs()
    fs.rmSync(tmp, { recursive: true, force: true })
  }
}, 30_000)
