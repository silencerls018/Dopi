import fs from 'node:fs'
import path from 'node:path'
import { createHash } from 'node:crypto'
import { projectDirById } from '../projects/repository'
import { resolveWorkspaceRelativePath } from '../workspace/workspacePaths'
import { atomicJson, type CrewScope } from './crewDeliveryStore'
import { CREW_ROLES, type CrewRole } from './crewDeliveryContract'
import type { CrewSources } from './crewPromptComposer'

export type WorkSource = { path: string; startLine: number; endLine: number }
export type CrewWork = {
  schema: 'crew-work/v1'; scope: CrewScope; source: WorkSource; sourceText: string
  snapshotPath: string; sceneLabel: string; sources: CrewSources; handoffId?: string; createdAt: string; templateVersion?: 2; coverageVersion?: 1; continuityVersion?: 1
}
export type WorkCaller = { projectId: string; role: CrewRole; sessionId: string; turnId: string }
export const sha256 = (text: string | Buffer): string => createHash('sha256').update(text).digest('hex')
export function workRoot(projectId: string): string {
  const root = projectDirById(projectId)
  if (!root) throw new Error('项目不存在，未创建制作上下文')
  return root
}
export function workPath(root: string, relative: string): string {
  return resolveWorkspaceRelativePath(root, `.oxlyc/crew-work/${relative}`)
}
export function workCaller(params: Record<string, unknown>): WorkCaller {
  const { projectId, role, sessionId, turnId } = params
  if (typeof projectId !== 'string' || !projectId.trim() || !CREW_ROLES.includes(role as CrewRole)
    || typeof sessionId !== 'string' || !sessionId.trim() || typeof turnId !== 'string' || !turnId.trim()) {
    throw new Error('缺少原生岗位/会话/本轮绑定；请重新连接项目工具，不向用户索取技术编号')
  }
  return { projectId, role: role as CrewRole, sessionId, turnId }
}
export function bindingFile(root: string, caller: WorkCaller): string {
  return workPath(root, `bindings/${sha256(JSON.stringify([caller.role, caller.sessionId, caller.turnId]))}.json`)
}
export function bindWork(root: string, caller: WorkCaller, workRef: string): void {
  atomicJson(bindingFile(root, caller), { ...caller, workRef })
}
export function boundWork(root: string, caller: WorkCaller): string | undefined {
  const file = bindingFile(root, caller)
  if (!fs.existsSync(file)) return undefined
  const binding = JSON.parse(fs.readFileSync(file, 'utf8')) as WorkCaller & { workRef: string }
  if (Object.entries(caller).some(([key, value]) => binding[key as keyof WorkCaller] !== value)) throw new Error('本轮制作绑定不一致')
  return binding.workRef
}
export function saveWork(root: string, work: CrewWork): string {
  const body = JSON.stringify(work, null, 2), ref = sha256(body), file = workPath(root, `refs/${ref}.json`)
  fs.mkdirSync(path.dirname(file), { recursive: true })
  try { fs.writeFileSync(file, body, { encoding: 'utf8', flag: 'wx' }) }
  catch (error) { if ((error as NodeJS.ErrnoException).code !== 'EEXIST') throw error }
  return ref
}
export function readWork(root: string, projectId: string, ref: string): CrewWork {
  if (!/^[a-f0-9]{64}$/.test(ref)) throw new Error('制作引用无效，请使用程序返回的固定引用')
  const body = fs.readFileSync(workPath(root, `refs/${ref}.json`), 'utf8')
  const work = JSON.parse(body) as CrewWork
  if (sha256(body) !== ref || work.schema !== 'crew-work/v1' || work.scope.projectId !== projectId) throw new Error('制作引用损坏或属于其他项目')
  return work
}

// These locks protect context creation/binding, separate from the delivery's project write lock.
const pending = new Map<string, Promise<unknown>>()
export async function serializeWork<T>(projectId: string, run: () => Promise<T>): Promise<T> {
  const next = (pending.get(projectId) ?? Promise.resolve()).catch(() => undefined).then(run)
  pending.set(projectId, next)
  try { return await next } finally { if (pending.get(projectId) === next) pending.delete(projectId) }
}
