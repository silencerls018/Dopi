/** IDs only. The main process resolves every selected take from the saved scene. */
export type SceneVideoSelection = { nodeId: string; resultId: string }
export type SceneVideoExportRequest = {
  projectId: string
  canvasId: string
  clips: SceneVideoSelection[]
}
export type SceneVideoExportResult = { canceled: true } | { canceled: false; path: string; clipCount: number }

/** Older saved node results can have a media URL but no assigned result ID. */
export const sceneTakeKey = (result: { id?: string; url?: string }): string => result.id || (result.url ? 'url:' + result.url : '')
