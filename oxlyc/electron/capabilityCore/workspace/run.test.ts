import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { zipSync } from 'fflate'
import { startMcpHttpServer, type McpHttpServerHandle } from '../mcpHttpServer'
import { ensureToken } from '../security'
import { readMcpPort } from '../lockfile'
import { beginCanvasAssistantTurn, canvasScopeToken, scopedCanvasParams } from '../canvasAssistantScope'
import { createCanvasMcpClient, type CanvasMcpResult } from '../../ai/nativeCanvas/mcpClient'
import { withCanvasDirectory } from '../../ai/nativeCanvas/canvasDirectory'
import { importNativeCanvasSkill, listNativeCanvasSkills, readInstalledNativeSkillPackage } from '../../ai/nativeCanvas/skills'
import { readBoundedZip } from '../../ai/nativeCanvas/skillZip'
import { CANVAS_FILE_PREFIX } from '../../shared/assistantFiles'
import { canvasWorkspaceTool, WORKSPACE_METHOD, WORKSPACE_TOOL, type WorkspaceRequest } from '../../shared/canvasWorkspace'
import { deliveredCanvasFile, type CanvasChatActivity } from '../../shared/canvasChat'
import { runWorkspace } from './run'
import { clearPendingFiles, handlePendingFile } from './pendingFiles'

vi.mock('electron', () => ({ app: { getPath: () => tmp, getAppPath: () => process.cwd() }, session: { defaultSession: {} } }))
vi.mock('../../systemProxy', () => ({ applySystemProxy: vi.fn(async () => {}) }))
vi.mock('../lockfile', () => ({ readLiveInstance: () => null, writeMcpPort: () => undefined, readMcpPort: vi.fn(() => null) }))

let server: McpHttpServerHandle | undefined
let root: string, tmp: string, projectId: string
const turns: Array<() => void> = []
const markdown = '---\nname: scene-notes\ndescription: 整理场次\n---\n# 使用步骤\n按 references/说明.md 整理。\n'

beforeEach(async () => {
  tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'canvas-workspace-'))
  for (const key of ['PROJECTS', 'SETTINGS', 'CAPABILITY']) vi.stubEnv('OXLYC_' + key + '_DIR', path.join(tmp, key))
  const { createNamedProject } = await import('../core')
  const { projectDirById } = await import('../../projects/repository')
  projectId = createNamedProject('工作区测试').id
  root = projectDirById(projectId)!
  fs.mkdirSync(path.join(root, 'assets/imported'), { recursive: true })
  ensureToken()
  server = await startMcpHttpServer()
  vi.mocked(readMcpPort).mockReturnValue(server.port)
})

afterEach(async () => {
  for (const stop of turns.splice(0)) stop()
  clearPendingFiles(projectId)
  await server?.close()
  server = undefined
  vi.mocked(readMcpPort).mockReturnValue(null)
  vi.unstubAllEnvs()
  if (path.dirname(tmp) !== path.resolve(os.tmpdir()) || !path.basename(tmp).startsWith('canvas-workspace-')) throw Error('Unexpected fixture')
  fs.rmSync(tmp, { recursive: true, force: true })
})

function read(result: CanvasMcpResult) {
  const text = result.content?.[0]?.text
  expect(result.isError, text).not.toBe(true)
  return JSON.parse(text!)
}

function turn(extra: Partial<Parameters<typeof beginCanvasAssistantTurn>[0]> = {}) {
  const scope = { projectId, canvasId: 'canvas', threadId: 'thread-1', agent: 'codex',
    message: '帮我创建文件并导出为 ZIP', ...extra }
  const events: CanvasChatActivity[] = []
  const stop = beginCanvasAssistantTurn(scope, event => events.push(event))
  turns.push(stop)
  const client = createCanvasMcpClient(scope, new AbortController().signal)
  const directory = withCanvasDirectory(client, { feedback: scope.assetFeedback })
  const call = (args: WorkspaceRequest) => directory.callTool('oxlyc_canvas_run', { name: WORKSPACE_TOOL, arguments: args })
  const run = async (args: WorkspaceRequest) => read(await call(args))
  const direct = (request: WorkspaceRequest) => runWorkspace(scopedCanvasParams(scope, WORKSPACE_METHOD,
    canvasWorkspaceTool.build({ ...request, projectId })))
  return { stop, client, directory, call, run, direct, events }
}

const write = (content: string, name = 'draft.txt'): WorkspaceRequest =>
  ({ action: 'write', files: [{ path: name, content }] })
const last = { action: 'import', source: 'lastExport' } as const
const bundle = { action: 'export', fileName: '场次.zip' } as const

it('supports the Hermes directory while its turn is active and never reuses a native task through that token', async () => {
  const scope = { projectId, canvasId: 'canvas', threadId: 'same-thread' }
  const token = canvasScopeToken({ ...scope, attachmentReader: 'hermes', toolDirectory: true })
  const call = async (args: WorkspaceRequest) => {
    const response = await fetch('http://127.0.0.1:' + server!.port + '/mcp/canvas', { method: 'POST',
      headers: { authorization: 'Bearer ' + token, 'content-type': 'application/json' },
      body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name: 'oxlyc_canvas_run',
        arguments: { name: WORKSPACE_TOOL, arguments: args } } }) })
    return (await response.json()).result as CanvasMcpResult
  }
  const stop = beginCanvasAssistantTurn({ ...scope, agent: 'hermes', message: '帮我把整理好的文件打包' })
  turns.push(stop)
  read(await call(write('Hermes')))
  const saved = read(await call(bundle))
  const files = readBoundedZip(fs.readFileSync(path.join(root, saved.path)))
  expect(Buffer.from(files[0].bytes).toString()).toBe('Hermes')
  stop()
  const native = turn(scope)
  await native.run(write('Codex'))
  expect((await call({ action: 'read' })).isError).toBe(true)
  expect((await native.call(last)).isError).toBe(true)
  expect(await native.run({ action: 'read' })).toMatchObject({ text: 'Codex' })
})

it('keeps the workspace out of history-only sessions', async () => {
  const history = turn({ assetFeedback: 'history' })
  expect((await history.client.listTools()).some(item => item.name === WORKSPACE_TOOL)).toBe(false)
  expect(() => history.direct(write('ignored'))).toThrow()
})

it.each([
  ['independent', '我不是让你给我MD文件吗？你在搞什么呀？我不用你往那个资产库里写了'],
  ['readOnly', '不要写入资产库，直接给我一份 MD 文件'],
  ['prompt', '把刚才的提示词改一下，给我 MD 文件，不要写入资产库'],
  ['cardDraft', '给我一份全剧资产库的提示词，保存为 Hunter.md'],
] as const)('delivers the requested MD from the signed Hermes directory in %s', async (assetFeedback, message) => {
  const scope = { projectId, canvasId: 'canvas', threadId: 'hermes-thread' }
  const token = canvasScopeToken({ ...scope, attachmentReader: 'hermes', toolDirectory: true })
  const events: CanvasChatActivity[] = []
  turns.push(beginCanvasAssistantTurn({ ...scope, agent: 'hermes', assetFeedback, message }, item => events.push(item)))
  const call = async (args: WorkspaceRequest) => {
    const response = await fetch('http://127.0.0.1:' + server!.port + '/mcp/canvas', { method: 'POST',
      headers: { authorization: 'Bearer ' + token, 'content-type': 'application/json' },
      body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name: 'oxlyc_canvas_run',
        arguments: { name: WORKSPACE_TOOL, arguments: args } } }) })
    return read((await response.json()).result)
  }
  const content = Array.from({ length: 89 }, (_, n) => '## Prompt ' + n + '\n' + '场景'.repeat(256)).join('\n\n')
  await call(write(content, 'Hunter.md'))
  const saved = await call({ action: 'export', path: 'Hunter.md', fileName: 'Hunter.md' })
  expect(saved).toMatchObject({ ok: true, path: CANVAS_FILE_PREFIX + 'Hunter.md' })
  expect(fs.readFileSync(path.join(root, saved.path), 'utf8')).toBe(content)
  expect(events.at(-1)).toMatchObject({ status: 'done', label: '导出文件到项目',
    deliveredFile: { projectId, fileName: 'Hunter.md', bytes: Buffer.byteLength(content) } })
})

it('does not auto-publish or authorize node edits for a script requested as a document', async () => {
  const task = turn({ message: '把附件拆资产，只要 MD 文件' })
  expect((await task.client.callTool('oxlyc_drama_analysis', { action: 'start' })).isError).toBe(true)
  expect((await task.client.callTool('oxlyc_add_nodes', { nodes: [{ kind: 'text', title: '清单', text: '不应出现在画布' }] })).isError).toBe(true)
  await task.run(write('## 资产清单'))
  const saved = await task.run({ action: 'export', fileName: '资产清单.md' })
  expect(fs.readFileSync(path.join(root, saved.path), 'utf8')).toBe('## 资产清单')
})

it('offers a validated draft only to its desktop chat and saves exactly once after the turn has ended', async () => {
  const task = turn({ message: '成品呢', assetFeedback: 'independent' })
  const fileName = '草稿.md'
  const content = '# 原始版本'
  const request = { action: 'export', fileName } as const
  await task.run(write(content))
  const response = await task.call(request)
  expect(response.isError).toBe(true)
  const pending = task.events.at(-1)!.pendingFile!
  expect(pending).toMatchObject({ projectId, canvasId: 'canvas', fileName, bytes: Buffer.byteLength(content) })
  expect(JSON.stringify(response)).not.toContain(pending.id)
  expect(JSON.stringify(task.events)).not.toContain(content)
  expect(task.events.map(deliveredCanvasFile).some(Boolean)).toBe(false)
  await task.call(request)
  expect(task.events.at(-1)?.pendingFile?.id).toBe(pending.id)
  await task.run(write('改动'))
  task.stop()
  const save = { ...pending, action: 'save' as const, threadId: 'thread-1' }
  expect(handlePendingFile({ ...save, action: 'check' }, root)).toEqual({ status: 'pending' })
  for (const override of [{ projectId: 'other' }, { threadId: 'other' }, { canvasId: 'other' }, { id: 'unknown' }, { fileName: '../bad.md' }]) {
    expect(handlePendingFile({ ...save, ...override }, root)).toEqual({ status: 'expired' })
  }
  expect(handlePendingFile(save, tmp)).toEqual({ status: 'expired' })
  expect(fs.existsSync(path.join(root, CANVAS_FILE_PREFIX))).toBe(false)
  const dir = path.join(root, CANVAS_FILE_PREFIX)
  fs.mkdirSync(dir, { recursive: true })
  fs.writeFileSync(path.join(dir, fileName), '原文件')
  const receipt = handlePendingFile(save, root)
  expect(receipt).toEqual({ status: 'saved', fileName: '草稿 (2).md', bytes: pending.bytes })
  expect(handlePendingFile(save, root)).toEqual(receipt)
  expect(fs.readFileSync(path.join(dir, fileName), 'utf8')).toBe('原文件')
  expect(fs.readFileSync(path.join(dir, '草稿 (2).md'), 'utf8')).toBe(content)
  expect(fs.readdirSync(dir)).toHaveLength(2)
  const next = turn({ assetFeedback: 'independent', message: '加一行' })
  await next.run(last)
  expect((await next.run({ action: 'read' })).text).toBe(content)
})

it('can retry a failed project write without invoking the model or following a redirected folder', async () => {
  const task = turn({ message: '给我 MD 文件' })
  const link = path.join(root, 'exports', '画布助手')
  const outside = path.join(tmp, 'other')
  fs.mkdirSync(outside)
  fs.symlinkSync(outside, link, process.platform === 'win32' ? 'junction' : 'dir')
  const response = await task.client.callTool('oxlyc_deliver_file', { fileName: '清单.md', content: '仅限当前项目' })
  expect(response.isError).toBe(true)
  const activity = task.events.at(-1)!
  expect(activity.message).toContain('链接')
  expect(activity.pendingFile?.fileName).toBe('清单.md')
  const request = { ...activity.pendingFile!, threadId: 'thread-1', action: 'save' as const }
  task.stop()
  expect(handlePendingFile(request, root).status).toBe('error')
  expect(fs.readdirSync(outside)).toEqual([])
  fs.unlinkSync(link)
  expect(handlePendingFile(request, root).status).toBe('saved')
  expect(fs.readFileSync(path.join(root, CANVAS_FILE_PREFIX, '清单.md'), 'utf8')).toBe('仅限当前项目')
})

it('rejects unsafe drafts, removes pending data on expiry and respects explicit refusals', async () => {
  const task = turn({ message: '成品呢' })
  await task.run(write('未校验的内容'))
  for (const fileName of ['../foo.md', 'test.json', 'run.cmd', 'bad.srt']) {
    expect((await task.call({ action: 'export', fileName })).isError).toBe(true)
    expect(task.events.at(-1)?.pendingFile).toBeUndefined()
  }
  await task.call(bundle)
  const pending = task.events.at(-1)!.pendingFile!
  expect(pending.fileName).toBe(bundle.fileName)
  const now = vi.spyOn(Date, 'now').mockReturnValue(pending.expiresAt)
  try {
    expect(handlePendingFile({ ...pending, action: 'save', threadId: 'thread-1' }, root).status).toBe('expired')
  } finally { now.mockRestore() }
  task.stop()
  const denied = turn({ message: '只在聊天里回复，不要导出文件' })
  await denied.run(write('私有草稿'))
  expect((await denied.call(bundle)).isError).toBe(true)
  expect(denied.events.at(-1)).toMatchObject({ status: 'error', message: '本轮未确认导出需求，未保存文件。' })
  expect(denied.events.at(-1)?.pendingFile).toBeUndefined()
  expect(fs.existsSync(path.join(root, CANVAS_FILE_PREFIX))).toBe(false)
})

it('delivers a Skill via the signed directory in an independent task and edits a copy of the installed package', async () => {
  const task = turn({ assetFeedback: 'independent', message: '做一个 Skill，打包发给我' })
  const catalog = read(await task.directory.callTool('oxlyc_canvas_directory', { topic: 'creative' }))
  expect(catalog.tools).toContainEqual(expect.objectContaining({ name: WORKSPACE_TOOL }))
  expect(catalog.tools).not.toContainEqual(expect.objectContaining({ name: 'oxlyc_create_image_node' }))
  expect((await task.directory.callTool('oxlyc_canvas_run', { name: 'oxlyc_read_canvas', arguments: {} })).isError).toBe(true)
  expect((await task.call({ action: 'import', source: 'selectedSkill' })).isError).toBe(true)
  const source = '按场号排序。'
  const ref = 'references/说明.md'
  await task.run({ action: 'write', files: [{ path: 'SKILL.md', content: markdown }, { path: ref, content: source }] })
  expect(task.events.some(item => item.deliveredFile)).toBe(false)
  const request = { ...bundle, skill: true }
  const [saved, retry] = await Promise.all([task.run(request), task.run(request)])
  expect(saved).toMatchObject({ ok: true, fileName: bundle.fileName, path: CANVAS_FILE_PREFIX + bundle.fileName, skillName: 'scene-notes' })
  expect(retry).toEqual(saved)
  expect(task.events.map(deliveredCanvasFile)).toContainEqual({ projectId, fileName: bundle.fileName, bytes: saved.bytes })
  const file = path.join(root, saved.path)
  expect(fs.statSync(file).size).toBe(saved.bytes)
  expect(listNativeCanvasSkills()).toEqual([])
  const { skill } = importNativeCanvasSkill(file)
  expect(skill.name).toBe('scene-notes')
  task.stop()

  const edit = turn({ assetFeedback: 'independent', skillId: skill.id })
  await edit.run({ action: 'import', source: 'selectedSkill' })
  expect(await edit.run({ action: 'read', path: ref })).toMatchObject({ text: source })
  await edit.run(write('按时间排序。', ref))
  const copy = await edit.run(request)
  expect(copy.fileName).toBe('场次 (2).zip')
  const readRef = (id: string) => Buffer.from(readInstalledNativeSkillPackage(id).pkg.files.find(f => f.relativePath === ref)!.bytes).toString()
  expect(readRef(importNativeCanvasSkill(path.join(root, copy.path)).skill.id)).toBe('按时间排序。')
  expect(readRef(skill.id)).toBe(source)
})

it('preserves binary attachments, restores the exact ZIP only to its owner and rejects changed bytes', async () => {
  const bytes = Uint8Array.of(0xff, 0, 3, 99)
  const archive = zipSync({ '素材/data.bin': bytes, '说明.txt': Buffer.from('一') })
  const file = path.join(root, 'assets/imported/input.zip')
  fs.writeFileSync(file, archive)
  const task = turn({ agent: 'dopi', attachments: [{ id: 'upload', kind: 'file', fileName: 'input.zip',
    contentType: 'application/zip', url: 'oxlyc-local://asset/' + projectId + '/assets/imported/input.zip' }] })
  expect((await task.call({ action: 'import', source: 'attachment', attachmentId: 'absent' })).isError).toBe(true)
  const input = { action: 'import', source: 'attachment', attachmentId: 'upload' } as const
  expect((await task.run(input)).files).toHaveLength(2)
  expect((await task.call({ action: 'read', path: '素材/data.bin' })).isError).toBe(true)
  await task.run(write('二', '说明.txt'))
  expect((await task.call(input)).isError).toBe(true)
  const saved = await task.run(bundle)
  const target = path.join(root, saved.path)
  const restored = readBoundedZip(fs.readFileSync(target))
  expect(Buffer.from(restored.find(f => f.relativePath === '素材/data.bin')!.bytes)).toEqual(Buffer.from(bytes))
  expect(fs.readFileSync(file)).toEqual(Buffer.from(archive))
  task.stop()

  for (const mode of [{ threadId: 'other' }, { canvasId: 'other' }, { agent: 'codex' }, { assetFeedback: 'independent' }] as const) {
    const isolated = turn({ agent: 'dopi', ...mode })
    expect((await isolated.call(last)).isError).toBe(true)
    isolated.stop()
  }
  const next = turn({ agent: 'dopi' })
  expect(await next.run({ action: 'list' })).toEqual({ files: [], bytes: 0 })
  await next.run(last)
  expect(await next.run({ action: 'read', path: '说明.txt' })).toEqual({ text: '二', complete: true })
  next.stop()
  fs.appendFileSync(target, 'modified')
  const changed = turn({ agent: 'dopi' })
  const denied = await changed.call(last)
  expect(denied.isError).toBe(true)
  expect(denied.content?.[0]?.text).toContain('已改变')
  expect((await changed.run({ action: 'list' })).files).toEqual([])
})

it('revokes outstanding writes and stale signed clients on cancellation, even after the same chat resumes', async () => {
  const task = turn()
  await task.run(write('不要落盘'))
  const pending = task.direct(bundle)
  task.stop()
  await expect(pending).rejects.toThrow()
  expect(fs.existsSync(path.join(root, CANVAS_FILE_PREFIX))).toBe(false)
  const replacement = turn()
  await expect(task.client.callTool(WORKSPACE_TOOL, write('stale'))).rejects.toThrow()
  expect(await replacement.run({ action: 'list' })).toEqual({ files: [], bytes: 0 })
  expect((await replacement.call(last)).isError).toBe(true)
})

it('allows analysis but honors explicit no-export instructions and refuses unlisted fields or other projects', async () => {
  const task = turn({ assetFeedback: 'readOnly', message: '只在聊天里回答，不要生成文件' })
  await task.run(write('私有草稿'))
  expect(await task.run({ action: 'read' })).toEqual({ text: '私有草稿', complete: true })
  expect((await task.call(bundle)).isError).toBe(true)
  expect((await task.client.callTool(WORKSPACE_TOOL, { ...bundle, directory: '../' })).isError).toBe(true)
  await expect(task.client.callTool(WORKSPACE_TOOL, { ...bundle, projectId: 'elsewhere' })).rejects.toThrow('其他项目')
  expect(fs.existsSync(path.join(root, CANVAS_FILE_PREFIX))).toBe(false)
})

it('serializes writes, paginates text, and limits distinct deliveries without overwriting files', async () => {
  const task = turn()
  const content = '甲'.repeat(16000) + '尾'
  const [,, page] = await Promise.all([task.direct(write('初稿')), task.direct(write(content)), task.direct({ action: 'read' })])
  expect(page).toMatchObject({ text: content.slice(0, -1), complete: false, nextOffset: 16000 })
  expect(await task.direct({ action: 'read', offset: 16000 })).toEqual({ text: '尾', complete: true })
  await expect(task.direct({ action: 'read', offset: 16002 })).rejects.toThrow('偏移量')
  for (let i = 0; i < 8; i++) await task.direct({ action: 'export', fileName: i + '.txt' })
  await expect(task.direct(bundle)).rejects.toThrow('8')
  await task.direct({ action: 'export', fileName: '1.txt' })
  expect(fs.readdirSync(path.join(root, CANVAS_FILE_PREFIX))).toHaveLength(8)
})

it('can read back its own largest allowed workspace despite ZIP header overhead', async () => {
  const task = turn()
  const size = 1024 * 1024
  await task.direct({ action: 'write', files: Array.from({ length: 8 }, (_, i) => ({ path: i + '.txt', content: 'a'.repeat(size) })) })
  await task.direct(bundle)
  task.stop()
  const next = turn()
  await expect(next.direct(last)).resolves.toMatchObject({ bytes: 8 * size })
})

it('continues single text deliveries, deduplicates replays across tools and changes only the next copy', async () => {
  const task = turn({ message: '帮我生成一个 TXT 文件' })
  const fileName = 'list.txt'
  const args = { name: 'oxlyc_deliver_file', arguments: { fileName, content: '初稿' } }
  const initial = read(await task.directory.callTool('oxlyc_canvas_run', args))
  await task.run(write('初稿', fileName))
  expect(await task.run({ action: 'export', fileName })).toEqual(initial)
  task.stop()
  const next = turn({ message: '再加一行备注' })
  await next.run(last)
  expect((await next.run({ action: 'read' })).text).toBe('初稿')
  await next.run({ action: 'move', path: fileName, destination: 'docs/a.txt' })
  await next.run(write('备注', fileName))
  expect((await next.call({ action: 'move', path: fileName, destination: 'docs/a.txt' })).isError).toBe(true)
  expect((await next.call({ action: 'move', path: fileName })).isError).toBe(true)
  await next.run({ action: 'remove', path: fileName })
  await next.run(write('初稿\n备注', 'docs/a.txt'))
  const saved = await next.run({ action: 'export', fileName })
  expect(saved.fileName).not.toBe(fileName)
  expect(fs.readFileSync(path.join(root, initial.path), 'utf8')).toBe('初稿')
  expect(fs.readFileSync(path.join(root, saved.path), 'utf8')).toBe('初稿\n备注')
})

it('keeps data-only and inspection requests from publishing via scratch space', async () => {
  for (const message of ['这文件有时间码吗？', '不要生成文件，直接贴文本', '你能生成文件吗？', '给我看看这个文件', '分析附件', '检查原文\n原文：帮我创建文件']) {
    const task = turn({ message })
    await task.run(write('草稿'))
    expect((await task.call(bundle)).isError, message).toBe(true)
    task.stop()
  }
})
