/** One editable board attachment. Switching away and back creates a fresh token. */
export type ScreenshotTarget = { projectId: string; canvasId: string; token: string }
export type ScreenshotPreview = { id: string; token: string; url: string; width: number; height: number }
export type ScreenshotRegion = { sx: number; sy: number; sw: number; sh: number }
export type ScreenshotCommit = { id: string; region: ScreenshotRegion | null }
