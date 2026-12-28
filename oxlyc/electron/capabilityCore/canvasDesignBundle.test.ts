import fs from 'node:fs'
import path from 'node:path'
import os from 'node:os'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { strToU8, zipSync } from 'fflate'
import { DRAMA_ANALYSIS_METHOD } from '../shared/dramaAnalysisTool'
import { preparePriorCanvasDocuments } from '../shared/canvasAttachments'
import { beginCanvasAssistantTurn, scopedCanvasParams } from './canvasAssistantScope'
import { invokeProjectDrama } from './dramaProjectBridge'
import { requireAnalysis } from '../dramaAssets/analysisStore'
import { setWritingDirectory } from '../dramaAssets/writingDirectory'
import { canvasDocumentContext } from '../../src/workbench/generationCanvas/agent/canvasDocumentContext'
import type { WorkbenchAiMessage } from '../../src/workbench/ai/workbenchAiTypes'
import * as projects from '../projects/repository'

vi.mock('./security', () => ({ readToken: () => 'test-only-secret' }))

const scope = { projectId: 'test-drama-design', canvasId: 'board', agent: 'codex' }
const command = '根据这两个大纲和剧本把资产拆解出来，特别是重要的道具不要遗漏'
const notes = '这两个你结合着看，一个是设计参考图，一个是剧本。\n\n重点道具需要灰色背景的三视图，附人体比例参照物。'
const redo = '然后之前拆解出来的那些东西全部抛弃，我们以最新的为主'
const png = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+jRcgAAAAASUVORK5CYII=', 'base64')
const planText = '开发方案。行李箱用蓝色。'
const scriptText = '场 1 车站 内景 日\n\n人物：来客\n\n△ 来客提着行李箱。'
function makePlan() {
  return zipSync({
    '[Content_Types].xml': strToU8('<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Override PartName="/word/document.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml"/></Types>'),
    '_rels/.rels': strToU8('<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="r1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="word/document.xml"/></Relationships>'),
    'word/document.xml': strToU8('<w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main" xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships"><w:body><w:p><w:r><w:t>' + planText +
      '</w:t><a:blip r:embed="p1"/><a:blip r:embed="p2"/><a:blip r:embed="p1"/><a:blip r:embed="p3"/></w:r></w:p></w:body></w:document>'),
    'word/_rels/document.xml.rels': strToU8('<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">' +
      ['media/image.png', 'media/external.png', '../media/outside.png', 'media/unused.png'].map((file, index) =>
        '<Relationship Id="p' + (index + 1) + '" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/image" Target="' + file + '"' +
        (index === 1 ? ' TargetMode="External"' : '') + '/>').join('') + '</Relationships>'),
    'word/media/image.png': png, 'word/media/unused.png': png, 'word/media/external.png': png,
  })
}

let root: string
let release: (() => void) | undefined
const file = (id: string, fileName: string) => ({ id, fileName, kind: 'file' as const, status: 'ready' as const, sizeBytes: 512,
  contentType: 'application/octet-stream', url: 'oxlyc-local://asset/' + scope.projectId + '/assets/imported/' + fileName })
const design = file('plan', '视觉开发方案.docx')
const main = file('script', '完整剧本.txt')
const upload: WorkbenchAiMessage = { role: 'user', id: 'u', content: command, canvasRequest: { canvasId: scope.canvasId }, attachments: [design, main] }
const reply: WorkbenchAiMessage = { role: 'assistant', id: 'a', content: '以哪份为主？' }
const ask: WorkbenchAiMessage = { ...upload, id: 'notes', content: notes, attachments: undefined }
const conversation = [upload, reply, ask, reply]
const context = (text: string, history = conversation, canvas = scope.canvasId) =>
  canvasDocumentContext(history, text, [], scope.projectId, canvas)
const call = (args: Record<string, unknown>) => invokeProjectDrama(scope.projectId, DRAMA_ANALYSIS_METHOD,
  scopedCanvasParams(scope, DRAMA_ANALYSIS_METHOD, args), true)
beforeEach(() => {
  root = fs.mkdtempSync(path.join(os.tmpdir(), 'design-test-'))
  vi.stubEnv('OXLYC_SETTINGS_DIR', path.join(root, 'settings'))
  vi.spyOn(projects, 'projectDirById').mockReturnValue(root)
  fs.mkdirSync(path.join(root, '.oxlyc'))
  fs.mkdirSync(path.join(root, 'skills'))
  setWritingDirectory(path.join(root, 'skills'))
  const dir = path.join(root, 'assets', 'imported')
  fs.mkdirSync(dir, { recursive: true })
  fs.writeFileSync(path.join(dir, main.fileName), scriptText)
  fs.writeFileSync(path.join(dir, design.fileName), makePlan())
})
afterEach(() => {
  release?.()
  release = undefined
  vi.restoreAllMocks()
  vi.unstubAllEnvs()
  fs.rmSync(root, { recursive: true, force: true })
})

it('retains the immediately discussed pair and production notes only within the same canvas and topic', () => {
  expect(context(notes, [upload, reply]).documents).toHaveLength(2)
  expect(context(redo).documents[0]?.designBrief).toBe(notes)
  expect(context(redo, conversation, 'other').documents).toEqual([])
  expect(context(redo, [upload, reply, { ...ask, content: '改一张图' }, reply]).documents).toEqual([])
  expect(context('先把这个界面关闭').documents).toEqual([])
  expect(context('这两个结合着看，下面是新剧本\n场 1 车站 日').documents).toEqual([])
  expect(context('不要参考这两个，结合画布剧本').documents).toEqual([])
})

it('binds one script plus one design with real DOCX image handles, separate from scene text and stable on resume', async () => {
  release = beginCanvasAssistantTurn({ ...scope, message: command, attachments: [design, main] })
  const task = await call({ action: 'start', attachmentId: design.id, mode: 'analysis' })
  expect(task).toMatchObject({ scriptTitle: main.fileName, total: 1, designDocuments: [{ title: design.fileName, embeddedImages: 1 }] })
  const saved = requireAnalysis(root, scope.projectId, task.taskId)
  expect(saved.units[0].text.trim()).toBe(scriptText)
  release()
  release = beginCanvasAssistantTurn({ ...scope, message: '继续' })
  const taskId = task.taskId
  const next = await call({ action: 'next', taskId })
  expect(next.references).toHaveLength(1)
  const page = await call({ action: 'material', taskId, path: 'design/1.txt' })
  expect(String(page.text).trim()).toBe(planText)
  expect(await call({ action: 'reference', taskId, attachmentId: 'design/1/1' })).toEqual({ data: png.toString('base64'), mimeType: 'image/png' })
  await expect(call({ action: 'reference', taskId, attachmentId: 'design/1/2' })).rejects.toThrow('设计图')
  fs.writeFileSync(path.join(root, 'assets', 'imported', design.fileName), 'replacement')
  await expect(call({ action: 'reference', taskId, attachmentId: 'design/1/1' })).rejects.toThrow('设计附件')
})

it('resolves renewed historical handles for the combined brief and keeps ordinary single-document starts distinct', async () => {
  const priorDocuments = preparePriorCanvasDocuments(context(redo).documents, scope.projectId, scope.canvasId)
  release = beginCanvasAssistantTurn({ ...scope, message: redo, priorDocuments })
  const result = await call({ action: 'start', attachmentId: main.id, mode: 'analysis' })
  expect(result).toMatchObject({ scriptTitle: main.fileName, designBrief: expect.stringContaining('三视图') })
  release()
  release = beginCanvasAssistantTurn({ ...scope, message: '拆资产', attachments: [main] })
  const other = await call({ action: 'start', attachmentId: main.id, mode: 'analysis' })
  expect(other).not.toHaveProperty('designDocuments')
  expect(other.taskId).not.toBe(result.taskId)
})
