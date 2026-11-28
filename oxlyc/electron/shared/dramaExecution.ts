export type DramaExecutionApiChoice = {
  id: string
  label: string
  source: 'catalog' | 'role' | 'music' | 'bot'
  available: boolean
  reason?: string
  vendorKey?: string
  modelKey?: string
  modelAlias?: string
}

export function catalogDramaApiId(vendorKey: string, modelKey: string): string {
  return JSON.stringify(['catalog', vendorKey, modelKey])
}
