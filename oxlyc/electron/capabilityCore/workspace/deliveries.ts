import { createHash } from 'node:crypto'
import { prepareWorkspaceDelivery, type WorkspaceOutput } from '../canvasFileDelivery'
import { currentPendingFile, markPendingFileSaved, PendingFileError, retainPendingFile, saveFailure } from './pendingFiles'
import { workspaceAccess } from './access'

type Save = ReturnType<typeof prepareWorkspaceDelivery>['save']
type Receipt = ReturnType<Save> & { skillName?: string }
type Attempt = { receipt?: Receipt; pending?: string }
const deliveries = new WeakMap<AbortSignal, Map<string, Attempt>>()
// Only keep a locator and a checksum in memory. Never accept a model-supplied
// path or use a receipt from another project, thread or agent as a read grant.
const latest = new Map<string, { receipt: Receipt; digest: string }>()
export const digest = (bytes: Uint8Array) => createHash('sha256').update(bytes).digest('hex')
export const lastDelivery = (owner: string) => latest.get(owner)

function commit(attempt: Attempt, owner: string, hash: string, save: Save, active: () => void) {
  if (attempt.receipt) return attempt.receipt
  const receipt = save(active)
  attempt.receipt = receipt
  if (attempt.pending) markPendingFileSaved(attempt.pending, { status: 'saved', fileName: receipt.fileName, bytes: receipt.bytes })
  latest.delete(owner)
  latest.set(owner, { receipt, digest: hash })
  if (latest.size > 128) latest.delete(latest.keys().next().value!)
  return receipt
}

// An explicit click can save this exact validated output after the original
// lease ends. Do not capture the active turn, its signal or its input files.
function manualSave(attempt: Attempt, owner: string, hash: string, save: Save) {
  return () => {
    const { fileName, bytes } = commit(attempt, owner, hash, save, () => {})
    return { status: 'saved' as const, fileName, bytes }
  }
}

export function publishWorkspaceFile(signal: AbortSignal, root: string, name: string, output: WorkspaceOutput, active: () => void) {
  active()
  const { owner, allowExport, recovery } = workspaceAccess(signal)
  if (!allowExport && !recovery) throw new Error('本轮未确认导出需求，未保存文件。')
  const { bytes, save } = prepareWorkspaceDelivery(root, name, output)
  const hash = digest(bytes)
  const key = name + ':' + hash
  const turn = deliveries.get(signal) ?? new Map<string, Attempt>()
  const previous = turn.get(key)
  if (previous?.receipt) return previous.receipt
  if (!previous && turn.size >= 8) throw new Error('每次请求最多交付 8 份文件。')
  const attempt = previous ?? {}
  turn.set(key, attempt)
  deliveries.set(signal, turn)
  let notice = 'Dopi 未确认是否需要导出，文件尚未保存。'
  if (allowExport) {
    try { return commit(attempt, owner, hash, save, active) }
    catch (error) {
      const reason = saveFailure(error)
      if (!recovery || !reason) {
        if (!previous) turn.delete(key)
        throw error
      }
      notice = reason
    }
  }
  active()
  if (!recovery) throw new Error(notice)
  const file = (attempt.pending && currentPendingFile(attempt.pending)) ||
    retainPendingFile(recovery, root, name, bytes.length, manualSave(attempt, owner, hash, save))
  attempt.pending = file.id
  throw new PendingFileError(file, notice)
}
