export type CharacterRelation = {
  from: string
  to: string
  label: string
  sceneId: string
  quote: string
}

const normalize = (text: string) => text.replace(/\s+/gu, ' ').trim()

/** A relationship can refer to an off-screen person. Its evidence still belongs to one specific scene. */
export function readCharacterRelations(
  value: unknown,
  roleKeys: ReadonlySet<string>,
  sceneIds: ReadonlySet<string>,
  sourceCheck: Record<string, unknown>,
  script?: string,
): CharacterRelation[] {
  if (value === undefined) return []
  if (!Array.isArray(value)) throw new Error('meta.character_relations 应为数组')
  const normalizedScript = script?.trim() ? normalize(script) : undefined
  const relationships = new Map<string, CharacterRelation>()
  const quotesByScene = new Map<string, string[]>()
  for (const sceneId of sceneIds) {
    const checks = sourceCheck[sceneId]
    if (Array.isArray(checks)) {
      quotesByScene.set(sceneId, checks.flatMap(row => typeof row?.quote === 'string' ? [normalize(row.quote)] : []))
    }
  }
  for (const item of value) {
    if (!item || !['from', 'to', 'label', 'sceneId', 'quote'].every(key => typeof item[key] === 'string' && item[key].trim())) {
      throw new Error('人物关系需要两个角色编号、关系名称、场号和原文摘句')
    }
    const { from, to, sceneId } = item as CharacterRelation
    const label = item.label.trim()
    const quote = item.quote.trim()
    if (from === to || !roleKeys.has(from) || !roleKeys.has(to)) throw new Error('人物关系引用了相同或未登记的角色：' + from + '、' + to)
    if (!sceneIds.has(sceneId)) throw new Error('人物关系引用了未登记的场次：' + sceneId)
    const excerpt = normalize(quote)
    if (!quotesByScene.get(sceneId)?.some(text => text.includes(excerpt))) {
      throw new Error('请在第 ' + sceneId + ' 场的 source_check 中登记人物关系「' + label + '」的原文摘句：' + quote)
    }
    if (normalizedScript !== undefined && !normalizedScript.includes(excerpt)) throw new Error('本段原文中找不到人物关系摘句：' + quote)
    relationships.set(JSON.stringify([from, to, sceneId, label, excerpt]), { from, to, sceneId, label, quote })
  }
  return [...relationships.values()]
}
