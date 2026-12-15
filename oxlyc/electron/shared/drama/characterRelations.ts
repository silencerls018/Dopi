export type CharacterRelation = {
  from: string
  to: string
  label: string
  sceneId: string
  quote: string
  direction?: 'directed' | 'mutual'
}

export const characterRelationGuide = '在 meta.character_relations 记录本场原文明确支持的人物关系；没有就给空数组。每项含 from、to（角色 key）、label、sceneId（本场 sc）、quote（该场 source_check 中的连续原文摘句）。单向行为按发起者 from、接受者 to 排序并写 direction="directed"；双方共有的身份或明确互相的行为写 direction="mutual"。不同场次的变化和双方不同的行为分别记录。仅共同出场时留空。'

// Earlier working manuscripts did not have a direction field. Only a reciprocal
// relationship stated in the label can override their recorded from/to order.
const reciprocalRoles = new Set('亲兄弟 亲姐妹 兄弟 姐妹 兄妹 姐弟 父子 父女 母子 母女 闺蜜 发小 挚友 好友 朋友 未婚夫妻 未婚夫妇 夫妻 夫妇 情侣 恋人 同事 同僚 同学 同伴 战友 队友 同队 盟友 搭档 伙伴 师徒'.split(' '))
const relationshipNoun = /^([\p{Script=Han}]+?)(?:关系)?(?:$|[\s，,；;：:（(【、·/／+＋—-]|情深|反目|失和|决裂|兼)/u

export function isBidirectionalRelation(relation: Pick<CharacterRelation, 'direction' | 'label'>): boolean {
  if (relation.direction) return relation.direction === 'mutual'
  const label = relation.label.trim()
  return /^(?:互为|互相|相互|彼此)/u.test(label) || reciprocalRoles.has(relationshipNoun.exec(label)?.[1] ?? '')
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
    const { from, to, sceneId, direction } = item as CharacterRelation
    if (direction !== undefined && direction !== 'directed' && direction !== 'mutual') {
      throw new Error('人物关系的 direction 须为 directed 或 mutual')
    }
    const label = item.label.trim()
    const quote = item.quote.trim()
    if (from === to || !roleKeys.has(from) || !roleKeys.has(to)) throw new Error('人物关系引用了相同或未登记的角色：' + from + '、' + to)
    if (!sceneIds.has(sceneId)) throw new Error('人物关系引用了未登记的场次：' + sceneId)
    const excerpt = normalize(quote)
    if (!quotesByScene.get(sceneId)?.some(text => text.includes(excerpt))) {
      throw new Error('请在第 ' + sceneId + ' 场的 source_check 中登记人物关系「' + label + '」的原文摘句：' + quote)
    }
    if (normalizedScript !== undefined && !normalizedScript.includes(excerpt)) throw new Error('本段原文中找不到人物关系摘句：' + quote)
    const relation = { from, to, sceneId, label, quote, ...(direction && { direction }) }
    relationships.set(JSON.stringify([from, to, sceneId, label, excerpt]), relation)
  }
  return [...relationships.values()]
}
