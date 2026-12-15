import type { RawProject } from './originalBreakdownMerge'

/** Historical tables repeat catalog prompts alongside the scene/prop names that use them. */
export function updateLegacyPromptCopies(raw: RawProject, lookup: (category: string, name: string) => string | undefined) {
  const aliases = raw.canon as Record<string, Record<string, string>> | undefined
  const update = (record: RawProject) => {
    if (!record || typeof record !== 'object') return
    if (typeof record.asset === 'string' && typeof record.prompt === 'string') {
      record.prompt = lookup('人物资产', record.asset) ?? record.prompt
    }
    for (const kind of ['scene', 'prop'] as const) {
      const names = record[kind === 'scene' ? 'scenes' : 'props']
      const copies = record[kind + '_items']
      if (!Array.isArray(names) || !Array.isArray(copies)) continue
      copies.forEach((pair, index) => {
        if (!Array.isArray(pair) || typeof names[index] !== 'string') return
        const name = names[index]
        const canon = aliases?.[kind]
        const canonical = canon && Object.prototype.hasOwnProperty.call(canon, name) ? canon[name] : name
        const prompt = lookup(kind === 'scene' ? '场景资产' : '道具资产', canonical)
        if (prompt !== undefined) pair[1] = prompt
      })
    }
  }
  if (Array.isArray(raw.rows)) raw.rows.forEach(update)
  if (Array.isArray(raw.scene_index)) raw.scene_index.forEach(scene => {
    update(scene)
    if (Array.isArray(scene?.public_fragments)) scene.public_fragments.forEach(update)
  })
}
