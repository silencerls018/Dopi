export type PromptExportDestinationStatus = {
  path: string | null
  state: 'saved' | 'retrying' | 'blocked'
  error?: string
  updatedAt?: number
}

export type PromptExportStatusItem = {
  boardId: string
  taskId: string
  projectId: string
  state: 'saved' | 'retrying' | 'blocked'
  destinations: {
    project: PromptExportDestinationStatus
    desktop: PromptExportDestinationStatus
  }
  attempts: number
  nextRetryAt?: number
  lastError?: string
  updatedAt: number
}

export type PromptExportContractError = {
  issues: Array<{
    code: string
    path: string
    taskId?: string
    category?: 'content' | 'contract' | 'system'
    expected?: string
    actual?: string
    repairScope?: string[]
    autoRework?: boolean
  }>
  total: number
}

const CREW_CONTRACT_ERROR_PREFIX = 'crew-contract/v1:'

/** Parse the stable ledger error protocol; renderer localization happens after parsing. */
export function parsePromptExportContractError(error: string | null | undefined): PromptExportContractError | null {
  if (!error?.startsWith(CREW_CONTRACT_ERROR_PREFIX)) return null
  try {
    const value = JSON.parse(error.slice(CREW_CONTRACT_ERROR_PREFIX.length)) as Partial<PromptExportContractError>
    if (!Array.isArray(value.issues) || typeof value.total !== 'number') return null
    const issues = value.issues.flatMap((issue) => {
      if (!issue || typeof issue !== 'object') return []
      const row = issue as Record<string, unknown>
      if (typeof row.code !== 'string' || typeof row.path !== 'string') return []
      const category: 'content' | 'contract' | 'system' | undefined = row.category === 'content' || row.category === 'contract' || row.category === 'system'
        ? row.category
        : undefined
      const repairScope = Array.isArray(row.repairScope) && row.repairScope.every((item) => typeof item === 'string')
        ? row.repairScope as string[]
        : undefined
      return [{
        code: row.code,
        path: row.path,
        ...(typeof row.taskId === 'string' ? { taskId: row.taskId } : {}),
        ...(category ? { category } : {}),
        ...(typeof row.expected === 'string' ? { expected: row.expected } : {}),
        ...(typeof row.actual === 'string' ? { actual: row.actual } : {}),
        ...(repairScope ? { repairScope } : {}),
        ...(typeof row.autoRework === 'boolean' ? { autoRework: row.autoRework } : {}),
      }]
    })
    return issues.length === value.issues.length && value.total >= issues.length ? { issues, total: value.total } : null
  } catch {
    return null
  }
}

export function summarizePromptExports(exports: PromptExportStatusItem[]): {
  state: PromptExportStatusItem['state']
  count: number
} {
  const blocked = exports.filter((item) => item.state === 'blocked').length
  if (blocked > 0) return { state: 'blocked', count: blocked }
  const retrying = exports.filter((item) => item.state === 'retrying').length
  if (retrying > 0) return { state: 'retrying', count: retrying }
  return { state: 'saved', count: exports.length }
}
