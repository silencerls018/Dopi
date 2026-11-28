import fs from 'node:fs'
import path from 'node:path'
import { createHash, randomUUID } from 'node:crypto'
import { resolveProjectRelativePath } from '../projects/repository'
import type { CrewSources, AssembledUnit } from './crewPromptComposer'
import type { Issue } from './crewDeliveryContract'
import type { CrewDependencies } from './crewDeliveryDependencies'

export type CrewScope = { projectId: string; sceneId: string; runId: string }
export type CrewDeliveryAttempt = { sourceHash: string; attempts: number; phase: 'pending' | 'running' | 'complete' | 'blocked'; lastError?: string; verifiedAt?: string }
export type CrewState = { schema: 'crew-delivery/v1'; scope: CrewScope; sources: CrewSources; handoffId?: string; handoffError?: string; units: AssembledUnit[]; issues: Issue[]; nodeIds: Record<string, string>; canvasId?: string; status: string; updatedAt: string; dependencies?: CrewDependencies; reviewNotices?: Issue[]; deliveryAttempt?: CrewDeliveryAttempt }
function canonical(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(canonical)
  if (value && typeof value === 'object') return Object.fromEntries(Object.entries(value).sort(([a], [b]) => a.localeCompare(b)).map(([k, v]) => [k, canonical(v)]))
  return value
}
export function digest(value: unknown): string { return createHash('sha256').update(JSON.stringify(canonical(value))).digest('hex') }
export function scopeKey(scope: CrewScope): string { return digest([scope.projectId, scope.sceneId, scope.runId]).slice(0, 24) }
export function validateScope(params: Record<string, unknown>): CrewScope {
  for (const key of ['projectId', 'sceneId', 'runId']) if (typeof params[key] !== 'string' || !String(params[key]).trim()) throw new Error(`缺少 ${key}`)
  return { projectId: String(params.projectId).trim(), sceneId: String(params.sceneId).trim(), runId: String(params.runId).trim() }
}
export function emptyState(scope: CrewScope): CrewState {
  return { schema: 'crew-delivery/v1', scope, sources: {}, units: [], issues: [], nodeIds: {}, status: 'waiting', updatedAt: new Date().toISOString() }
}
export function deliveryDirectory(scope: CrewScope): string {
  return resolveProjectRelativePath(scope.projectId, `.oxlyc/crew-deliveries/${scopeKey(scope)}`)
}
export function crewDeliveryRoot(projectId: string): string {
  return resolveProjectRelativePath(projectId, '.oxlyc/crew-deliveries')
}
export function atomicJson(file: string, data: unknown): void {
  fs.mkdirSync(path.dirname(file), { recursive: true })
  const temp = `${file}.${randomUUID()}.tmp`
  try { fs.writeFileSync(temp, JSON.stringify(data, null, 2), 'utf8'); fs.renameSync(temp, file) }
  finally { fs.rmSync(temp, { force: true }) }
}
export function readState(dir: string, scope: CrewScope): CrewState {
  const file = path.join(dir, 'state.json')
  if (!fs.existsSync(file)) return emptyState(scope)
  const state = JSON.parse(fs.readFileSync(file, 'utf8')) as CrewState
  if (state.schema !== 'crew-delivery/v1' || scopeKey(state.scope) !== scopeKey(scope)) throw new Error('交付记录身份不符，保留原文件')
  return state
}
export function saveState(dir: string, state: CrewState): void {
  state.updatedAt = new Date().toISOString()
  atomicJson(path.join(dir, 'state.json'), state)
}
// Serialize all crew edits in one project, including separate scenes/runs.
const pending = new Map<string, Promise<unknown>>()
export async function serializeCrew<T>(projectId: string, action: () => Promise<T>): Promise<T> {
  const previous = pending.get(projectId) ?? Promise.resolve()
  const next = previous.catch(() => undefined).then(action)
  pending.set(projectId, next)
  try { return await next } finally { if (pending.get(projectId) === next) pending.delete(projectId) }
}
