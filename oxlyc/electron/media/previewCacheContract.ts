export type PreviewCacheSettings = { directory: string | null; retainOnDisable: boolean }
export type PreviewCacheInfo = PreviewCacheSettings & { path: string; bytes: number; files: number }
export type PreviewResult = { url: string; width?: number; height?: number; durationSeconds?: number }
export const PREVIEW_MAX_EDGE = { thumbnail: 96, browser: 256, browserLarge: 512, canvas: 1024 } as const
export type PreviewProfile = keyof typeof PREVIEW_MAX_EDGE
export type PreviewRequest = { projectId: string; url: string; kind: 'image' | 'video'; profile?: PreviewProfile }
export type PreviewCacheBridge = {
  onInvalidated?: (callback: (payload: { projectId?: string }) => void) => () => void
  lookup: (payload: PreviewRequest[]) => Promise<Array<PreviewResult | null>>
  info: (projectId: string) => Promise<PreviewCacheInfo>
  configure: (payload: { projectId: string; retainOnDisable?: boolean; directory?: 'choose' | 'default' }) => Promise<PreviewCacheInfo>
  clear: (projectId: string) => Promise<PreviewCacheInfo>
  generate: (payload: PreviewRequest) => Promise<PreviewResult>
}
