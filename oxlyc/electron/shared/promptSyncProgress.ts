export type PromptSyncPhase = 'fetching' | 'preparing' | 'uploading' | 'installing' | 'cleanup'
export type PromptSyncProgress = { phase: PromptSyncPhase; completed?: number; total?: number }
export type ReportPromptSyncProgress = (progress: PromptSyncProgress) => void
