export const publicationModes = ['append', 'replace', 'replace-keep-images'] as const
export type AnalysisPublicationMode = typeof publicationModes[number]

export function readPublicationMode(value: unknown): AnalysisPublicationMode {
  if (value === undefined || value === 'append') return 'append'
  if (value === 'replace' || value === 'replace-keep-images') return value
  throw new Error('请选择追加、整剧替换或保图替换。')
}

export type AnalysisPublicationReceipt = {
  mode: AnalysisPublicationMode
  added: number
  total: number
  alreadyPublished: boolean
  reviewCount: number
  libraryRevision: number
  preservedCards: number
  preservedImages: number
  unmatchedCards: number
  backupName?: string
}
