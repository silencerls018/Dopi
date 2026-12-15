import type { RawProject } from './originalBreakdownMerge'

export const promptKey = (category: string, name: string) => JSON.stringify([category, name])

/** Older providers may still supply prompts in a scene delivery. Keep them for
 * per-asset acceptance without touching the committed prompts of prior scenes. */
export function stageDiscoveryPrompts(delta: RawProject, previous: RawProject | null, prior?: Record<string, string>) {
  const suggestions = { ...prior }
  const pools = delta.assets as Record<string, unknown> | undefined
  const earlier = previous?.assets as Record<string, unknown> | undefined
  for (const category of ['人物资产', '场景资产', '道具资产']) {
    const rows = pools?.[category]
    if (!Array.isArray(rows)) continue // The normal merge reports invalid shapes.
    const oldRows = earlier?.[category]
    const known = new Set(Array.isArray(oldRows) ? oldRows.filter(Array.isArray).map(row => row[0]) : [])
    for (const row of rows) {
      if (!Array.isArray(row) || row.length !== 3 || typeof row[0] !== 'string' || typeof row[2] !== 'string') continue
      if (!known.has(row[0]) && row[2].trim()) suggestions[promptKey(category, row[0])] = row[2]
      row[2] = ''
    }
  }
  return Object.keys(suggestions).length ? suggestions : undefined
}
