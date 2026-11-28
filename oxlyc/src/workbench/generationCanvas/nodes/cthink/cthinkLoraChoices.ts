import type { SimpaiLoraDetails } from '../../../../desktop/simpaiBridgeTypes'

/** Rank the complete catalog before pagination; retain the native order within each group. */
export function cthinkLoraChoices(names: string[], details: Record<string, SimpaiLoraDetails>, query = ''): string[] {
  const search = query.trim().toLowerCase()
  const hasCover = (name: string) => Boolean(details[name]?.hasPreview || details[name]?.preview)
  return [...new Set(names)]
    .filter((name) => name !== 'None' && `${name} ${details[name]?.displayName || ''}`.toLowerCase().includes(search))
    .sort((left, right) => Number(hasCover(right)) - Number(hasCover(left)))
}
