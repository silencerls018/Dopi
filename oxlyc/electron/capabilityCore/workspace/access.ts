import { explicitlyDeclinesCanvasFile, requestsWorkspaceOutput } from '../../shared/canvasFileRequest'

export type DraftScope = { projectId: string; canvasId: string; threadId: string; agent?: string }
type Access = { owner: string; skillId?: string; allowExport: boolean; allowRevision: boolean; recovery?: DraftScope }
const permissions = new WeakMap<AbortSignal, Access>()

export function grantWorkspace(signal: AbortSignal, owner: string, skillId: string | undefined,
  message: string, scope?: Omit<DraftScope, 'threadId'> & { threadId?: string }) {
  // No command, installation or change to existing data. Users may make a
  // copy in their project's export directory, including novel deliverables.
  const recovery = scope?.threadId && !explicitlyDeclinesCanvasFile(message)
    ? { projectId: scope.projectId, canvasId: scope.canvasId, threadId: scope.threadId, agent: scope.agent } : undefined
  permissions.set(signal, { owner, skillId, recovery, allowExport: requestsWorkspaceOutput(message),
    allowRevision: requestsWorkspaceOutput(message, true) })
}

export function hasWorkspace(signal: AbortSignal) {
  return permissions.has(signal) && !signal.aborted
}

export function workspaceAccess(signal: AbortSignal) {
  const access = permissions.get(signal)
  if (!access || signal.aborted) throw new Error('当前任务不能访问工作区。')
  return access
}
