import crypto from 'node:crypto'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { afterEach, expect, it, vi } from 'vitest'
import { persistProjectBoardBinding, relocateProjectBoardDirectory } from './projectBoardBinding'
import { projectBoardId } from '../../kanban/projectBoard'

const roots: string[] = []
afterEach(() => {
  vi.unstubAllEnvs()
  for (const root of roots.splice(0)) fs.rmSync(root, { recursive: true, force: true })
})
function setup() {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'oxlyc-binding-'))
  roots.push(root)
  vi.stubEnv('OXLYC_SETTINGS_DIR', root)
  return root
}
it('persists separate immutable session bindings without changing the global board', () => {
  const root = setup()
  fs.mkdirSync(path.join(root, 'kanban'))
  fs.writeFileSync(path.join(root, 'kanban', 'current'), 'old-board')
  for (const projectId of ['项目一', 'project-b']) {
    const request = { input: 'test', sessionId: `session:${projectId}`, sessionKey: `session:${projectId}`,
      projectId, kanbanBoard: projectBoardId(projectId), workingDirectory: path.join(root, projectId) }
    persistProjectBoardBinding(request, root)
    persistProjectBoardBinding(request, root)
    const file = path.join(root, 'oxlyc', 'project-bindings', `${crypto.createHash('sha256').update(request.sessionId).digest('hex')}.json`)
    expect(JSON.parse(fs.readFileSync(file, 'utf8')).boardId).toBe(request.kanbanBoard)
    expect(() => persistProjectBoardBinding({ ...request, workingDirectory: root }, root)).toThrow('会话已绑定')
  }
  expect(fs.readFileSync(path.join(root, 'kanban', 'current'), 'utf8')).toBe('old-board')
})
it('updates the same board and session when the registered project folder moves', () => {
  const root = setup()
  const previous = path.join(root, 'first'), directory = path.join(root, 'second')
  fs.mkdirSync(directory)
  const id = 'a', board = projectBoardId(id)
  const metadata = path.join(root, 'kanban', 'boards', board, 'board.json')
  fs.mkdirSync(path.dirname(metadata), { recursive: true })
  fs.writeFileSync(metadata, JSON.stringify({ project_id: id, default_workdir: previous }))
  const request = { input: '', sessionId: 'original', sessionKey: 'original', projectId: id, kanbanBoard: board }
  persistProjectBoardBinding({ ...request, workingDirectory: previous }, root)
  fs.writeFileSync(path.join(root, 'recent-workspaces.json'), JSON.stringify([{ id, name: 'second', rootPath: directory, lastOpenedAt: 1 }]))
  relocateProjectBoardDirectory(id, previous, directory, root)
  persistProjectBoardBinding({ ...request, workingDirectory: directory }, root)
  expect(JSON.parse(fs.readFileSync(metadata, 'utf8')).default_workdir).toBe(directory)
  const bindings = path.join(root, 'oxlyc/project-bindings')
  expect(JSON.parse(fs.readFileSync(path.join(bindings, fs.readdirSync(bindings)[0]), 'utf8')).directory).toBe(directory)
})
it('refuses invalid project routing, but leaves non-board runs untouched', () => {
  const root = setup()
  const request = { input: 'test', sessionId: 'session', sessionKey: 'session' }
  persistProjectBoardBinding(request, root)
  expect(fs.readdirSync(root)).toEqual([])
  expect(() => persistProjectBoardBinding({ ...request, kanbanBoard: 'default' }, root)).toThrow('绑定不完整')
  expect(() => persistProjectBoardBinding({ ...request, projectId: 'a', kanbanBoard: projectBoardId('b'), workingDirectory: root }, root)).toThrow('绑定不完整')
})

it('seals each submitted page independently of mutable titles and session reuse', () => {
  const root = setup()
  const request = { input: '走流程', sessionId: 'session', sessionKey: 'session', projectId: 'a',
    kanbanBoard: projectBoardId('a'), workingDirectory: root,
    crewInput: { requestId: 'hermes-test-one', label: '1-1', text: '女人望着窗外，说：“他不来了。”', scope: 'page' as const } }
  persistProjectBoardBinding(request, root)
  persistProjectBoardBinding(request, root)
  const id = crypto.createHash('sha256').update('session:hermes-test-one').digest('hex')
  const inputs = path.join(root, 'kanban/boards', request.kanbanBoard, 'inputs')
  const snapshot = JSON.parse(fs.readFileSync(path.join(inputs, `${id}.json`), 'utf8'))
  expect(snapshot).toMatchObject({ projectId: 'a', text: request.crewInput.text, scope: 'page' })
  expect(snapshot.textHash).toBe(crypto.createHash('sha256').update(request.crewInput.text).digest('hex'))
  expect(() => persistProjectBoardBinding({ ...request, crewInput: { ...request.crewInput, text: '其他剧情' } }, root)).toThrow('已经锁定')
  persistProjectBoardBinding({ ...request, crewInput: { ...request.crewInput, requestId: 'hermes-test-two', label: '1-2', text: '第二场' } }, root)
  expect(fs.readdirSync(inputs)).toHaveLength(2)
  expect(() => persistProjectBoardBinding({ ...request, crewInput: { ...request.crewInput, requestId: 'hermes-empty', text: '' } }, root)).toThrow('输入快照无效')
})
