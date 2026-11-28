import type { GenerationNodeResult } from './generationCanvasTypes'

function resultIdentity(result: GenerationNodeResult): string {
  return result.id || result.url || result.thumbnailUrl || result.text || ''
}

export function mergeGenerationResultHistory(
  nextResult: GenerationNodeResult | undefined,
  previousResult: GenerationNodeResult | undefined,
  previousHistory: readonly GenerationNodeResult[] | undefined,
): GenerationNodeResult[] {
  const history: GenerationNodeResult[] = []
  const seen = new Set<string>()
  const add = (result: GenerationNodeResult | undefined): void => {
    if (!result) return
    const key = resultIdentity(result)
    if (!key || seen.has(key)) return
    seen.add(key)
    history.push(result)
  }
  add(nextResult)
  add(previousResult)
  previousHistory?.forEach(add)
  return history
}
