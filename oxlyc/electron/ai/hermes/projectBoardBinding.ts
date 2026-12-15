import crypto from 'node:crypto'
import fs from 'node:fs'
import path from 'node:path'
import { hermesRoot } from './hermesHome'
import { projectBoardId } from '../../kanban/projectBoard'
import { getSettingsRoot } from '../../settings/settingsRoot'
import { findRecentWorkspace } from '../../workspace/workspaceRegistry'
import { writeJsonFileAtomic } from '../../jsonFile'
import type { HermesRunRequest } from './types'

export function relocateProjectBoardDirectory(projectId: string, previous: string, directory: string, home = hermesRoot()): void {
  const file = path.join(home, 'kanban', 'boards', projectBoardId(projectId), 'board.json')
  if (!fs.existsSync(file)) return
  const metadata = JSON.parse(fs.readFileSync(file, 'utf8').replace(/^\uFEFF/, ''))
  if (metadata.project_id === projectId && typeof metadata.default_workdir === 'string'
      && path.relative(previous, metadata.default_workdir) === '') {
    writeJsonFileAtomic(file, { ...metadata, default_workdir: directory })
  }
}

/** Local, app-authored routing data, not model instructions or unsupported Runs fields. */
export function persistProjectBoardBinding(request: HermesRunRequest, root = hermesRoot()): void {
  if (!request.kanbanBoard) return
  const projectId = request.projectId?.trim()
  const directory = request.workingDirectory?.trim()
  if (!projectId || projectId === 'local' || !directory || !path.isAbsolute(directory)
    || request.kanbanBoard !== projectBoardId(projectId)) {
    throw new Error('当前项目的独立看板绑定不完整，未启动任务。请重新打开项目。')
  }
  const target = path.join(root, 'oxlyc', 'project-bindings', `${crypto.createHash('sha256').update(request.sessionId).digest('hex')}.json`)
  const binding = { sessionId: request.sessionId, projectId, boardId: request.kanbanBoard,
    projectName: request.kanbanBoardName || projectId, directory }
  fs.mkdirSync(path.dirname(target), { recursive: true })
  // A session must never be rebound to a different project, including concurrent requests.
  if (fs.existsSync(target)) {
    const previous = JSON.parse(fs.readFileSync(target, 'utf8'))
    if (previous.projectId !== projectId || previous.boardId !== request.kanbanBoard) {
      throw new Error('会话已绑定其他项目，未启动任务。请新建项目会话。')
    }
    if (previous.directory !== directory) {
      const registered = findRecentWorkspace(getSettingsRoot(), projectId)
      if (!registered || registered.missing || path.relative(registered.rootPath, directory) !== '') {
        throw new Error('会话已绑定其他项目，未启动任务。请新建项目会话。')
      }
      writeJsonFileAtomic(target, binding)
    }
    persistInput(request, root, projectId, directory)
    return
  }
  fs.writeFileSync(target, JSON.stringify(binding), { encoding: 'utf8', flag: 'wx' })
  persistInput(request, root, projectId, directory)
}

function persistInput(request: HermesRunRequest, root: string, projectId: string, directory: string): void {
  const input = request.crewInput
  if (!input) return
  if (typeof input.text !== 'string' || !input.text.trim() || input.text.length > 2_000_000
    || typeof input.label !== 'string' || input.label.length > 1000
    || !/^hermes-[\w-]+$/.test(input.requestId) || !['page', 'script'].includes(input.scope)) {
    throw new Error('当前剧本输入快照无效，未启动任务；请重新选择工作页面。')
  }
  const id = crypto.createHash('sha256').update(`${request.sessionId}:${input.requestId}`).digest('hex')
  const file = path.join(root, 'kanban', 'boards', request.kanbanBoard!, 'inputs', `${id}.json`)
  const content = JSON.stringify({ schema: 'crew-input/v1', ...input, projectId, directory,
    sessionId: request.sessionId, textHash: crypto.createHash('sha256').update(input.text).digest('hex') })
  fs.mkdirSync(path.dirname(file), { recursive: true })
  if (fs.existsSync(file)) {
    if (fs.readFileSync(file, 'utf8') !== content) throw new Error('同一轮剧本输入已经锁定，不能覆盖；请重新提交修改。')
  } else fs.writeFileSync(file, content, { encoding: 'utf8', flag: 'wx' })
}
