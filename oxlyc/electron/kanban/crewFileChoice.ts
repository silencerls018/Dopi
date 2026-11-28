import crypto from 'node:crypto'
import fs from 'node:fs'
import path from 'node:path'
import type { IpcMain } from 'electron'
import { hermesRoot } from '../ai/hermes/hermesHome'
import type { CrewFileAnswer, CrewFileQuestion } from './crewFileChoiceTypes'

type Options = { root: string; resolveProjectRoot: (id: string) => string | null | undefined; now?: () => number }

function directory(projectId: string, options: Options): string {
  const projectRoot = options.resolveProjectRoot(projectId)
  if (!projectRoot || !path.isAbsolute(projectRoot)) throw new Error('找不到当前项目')
  const board = 'oxlyc-' + crypto.createHash('sha256').update(projectId).digest('hex').slice(0, 20)
  const boardRoot = path.join(options.root, 'kanban', 'boards', board)
  const metadata = JSON.parse(fs.readFileSync(path.join(boardRoot, 'board.json'), 'utf8'))
  if (metadata.project_id !== projectId || path.resolve(metadata.default_workdir) !== path.resolve(projectRoot)) {
    throw new Error('资料问题与当前项目不匹配')
  }
  return path.join(boardRoot, 'file-decisions')
}

function pending(dir: string, id: string, projectId: string, now: number): CrewFileQuestion | null {
  if (!/^[a-f0-9]{64}$/.test(id)) return null
  if (fs.existsSync(path.join(dir, `${id}.answer.json`)) || fs.existsSync(path.join(dir, `${id}.closed`))) return null
  const file = path.join(dir, `${id}.request.json`)
  // The waiting worker refreshes this heartbeat; stopped runs cannot be answered.
  if (now - fs.statSync(file).mtimeMs > 15_000) return null
  const q = JSON.parse(fs.readFileSync(file, 'utf8'))
  if (q.schema !== 'crew-file-choice/v1' || q.id !== id || q.projectId !== projectId
      || !/^[A-Za-z0-9_-]+$/.test(q.taskId) || !Number.isSafeInteger(q.runId) || q.runId < 1
      || typeof q.purpose !== 'string' || !q.purpose.trim() || q.purpose.length > 500) return null
  return { id, projectId, taskId: q.taskId, runId: q.runId, purpose: q.purpose, createdAt: q.createdAt }
}

export function listCrewFileQuestions(projectId: string, options: Options): CrewFileQuestion[] {
  const dir = directory(projectId, options)
  if (!fs.existsSync(dir)) return []
  return fs.readdirSync(dir).filter(name => name.endsWith('.request.json')).flatMap(name => {
    try {
      const q = pending(dir, name.replace('.request.json', ''), projectId, (options.now ?? Date.now)())
      return q ? [q] : []
    } catch { return [] }
  }).sort((a, b) => a.createdAt - b.createdAt)
}

export function answerCrewFileQuestion(input: CrewFileAnswer, options: Options): { ok: boolean; error?: string } {
  try {
    if (!['have', 'missing', 'skip'].includes(input.choice)) throw new Error('请选择资料处理方式')
    const dir = directory(input.projectId, options)
    const question = pending(dir, input.id, input.projectId, (options.now ?? Date.now)())
    if (!question) throw new Error('这个问题已回答或任务已停止，请刷新后查看')
    const rawLocation = String(input.location || '').trim()
    let location = ''
    let isDirectory = false
    if (input.choice === 'have') {
      if (!rawLocation || rawLocation.length > 2000) throw new Error('请填写文件或目录位置')
      location = path.resolve(options.resolveProjectRoot(input.projectId)!, rawLocation)
      // A typo must not send the model back into another search/retry loop.
      const stat = fs.statSync(location)
      if (!stat.isFile() && !stat.isDirectory()) throw new Error('请选择文件或目录')
      isDirectory = stat.isDirectory()
    }
    const answer = JSON.stringify({ choice: input.choice, location, isDirectory, answeredAt: (options.now ?? Date.now)() })
    // Exclusive creation: two panels cannot overwrite the first submitted choice.
    const target = path.join(dir, `${input.id}.answer.json`)
    fs.writeFileSync(target, answer, { encoding: 'utf8', flag: 'wx' })
    return { ok: true }
  } catch (error) {
    const code = (error as NodeJS.ErrnoException).code
    return { ok: false, error: code === 'ENOENT' ? '找不到这个位置，请检查文件或目录路径' : code === 'EEXIST' ? '这个问题已经回答' : (error as Error).message }
  }
}

export function registerCrewFileChoiceIpc(ipc: Pick<IpcMain, 'handle'>, resolveProjectRoot: Options['resolveProjectRoot']): void {
  const options = { root: hermesRoot(), resolveProjectRoot }
  ipc.handle('oxlyc:crew-files:list', (_event, projectId: string) => {
    try { return { ok: true, questions: listCrewFileQuestions(String(projectId || ''), options) } }
    catch (error) { return { ok: false, error: (error as Error).message } }
  })
  ipc.handle('oxlyc:crew-files:answer', (_event, payload: CrewFileAnswer) => answerCrewFileQuestion(payload, options))
}
