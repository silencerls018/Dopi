import type { CharacterRelation } from '../../../electron/shared/drama/characterRelations'
import { projectCharacterGraph, type CharacterGraph, type GraphMode } from './characterGraph'

export type RelationPair = {
  other: string
  label: string
  tone: 'family' | 'interaction' | 'conflict' | 'common'
  scenes: string[]
  evidence: CharacterRelation[]
  fragments: Map<string, Set<string>>
  sourceIntro?: string
}

function sceneOrder(graph: CharacterGraph) {
  const order = new Map(Array.from(graph.scenes.keys(), (id, index) => [id, index]))
  return (a: string, b: string) => a === b ? 0 : (order.get(a) ?? Infinity) - (order.get(b) ?? Infinity)
    || a.localeCompare(b, 'zh-CN', { numeric: true })
}

/** A scene may reference a character in dialogue without an actual appearance. */
export function roleScenes(graph: CharacterGraph, roleKey: string) {
  const scenes = new Set<string>()
  for (const row of graph.appearances) if (row.roleKey === roleKey) scenes.add(row.sceneId)
  return [...scenes].sort(sceneOrder(graph))
}

const familyPairs = new Set('父子 母子 父女 母女 父母 亲属 兄弟 姐妹 兄妹 姐弟 夫妻 夫妇 祖孙 叔侄 舅甥 姑侄 婆媳 亲兄弟 亲姐妹 亲兄妹 亲姐弟'.split(' '))
const familyTitles = new Set(('父亲 母亲 爸爸 妈妈 生父 生母 养父 养母 继父 继母 儿子 女儿 养子 养女 继子 继女 ' +
  '哥哥 弟弟 姐姐 妹妹 舅舅 外甥 外甥女 伯父 叔叔 姑姑 姨妈 侄子 侄女 爷爷 奶奶 外公 外婆 孙子 孙女 外孙 外孙女 丈夫 妻子').split(' '))
const socialPairs = new Set('师徒 同学 同事 战友 同伴 队友 搭档 伙伴 好友 朋友 挚友 闺蜜 恋人 情侣 同僚 盟友'.split(' '))
const conflictActions = /^(?:相互|互相|彼此|再次)?(争执|争吵|冲突|对峙|威胁|袭击|攻击|追杀|追捕|追截|拦截|胁迫|背叛|枪击|开枪击中|夺枪|搏斗|交战|敌对)/u
const actions = /^(?:相互|互相|彼此|再次)?(道别|道谢|道歉|照顾|照料|保护|帮助|营救|救援|求助|合作|协作|搀扶|追踪|示范|阻拦|制止|引导|命令|指挥|请求|提醒|劝阻|指导|抢救|看守|催促|陪伴)/u

// In a mutual record the first noun need not describe "from". Keep both titles.
// Only parse a whole identity label, never a name mentioned in an action or quote.
function identity(label: string): Pick<RelationPair, 'label' | 'tone'> | undefined {
  const text = label.replace(/^(?:确认|确立|互为)/u, '').replace(/关系$/u, '').trim()
  if (familyPairs.has(text)) return { label: text, tone: 'family' }
  const titles = text.split(/\s*[与和、／/]\s*/u)
  if (titles.length === 2 && titles.every(title => familyTitles.has(title))) {
    return { label: titles.join('与'), tone: 'family' }
  }
  if (socialPairs.has(text)) return { label: text, tone: 'interaction' }
}

// A profile can clarify an existing pair, but can never create a link or identify a namesake.
function profileTitles(graph: CharacterGraph) {
  const names = new Map<string, string | null>()
  for (const { key, name } of graph.roles.values()) {
    for (const alias of new Set([name.trim(), name.split('·')[0].trim()])) {
      if (alias) names.set(alias, names.has(alias) ? null : key)
    }
  }
  const titles = new Map<string, { title: string; sourceIntro: string }[]>()
  for (const { key, name, intro } of graph.roles.values()) {
    if (!intro) continue
    for (const clause of intro.split(/[，,。；;！!？?]/u)) {
      const [who, title, rest] = clause.trim().split('的')
      if (!title || rest !== undefined || title.length > 6 || /[非不未无曾假前]/u.test(title)) continue
      const other = names.get(who)
      if (!other || other === key) continue
      const id = JSON.stringify([key, other].sort())
      const found = titles.get(id) ?? []
      found.push({ title, sourceIntro: name + ' · ' + clause.trim() })
      titles.set(id, found)
    }
  }
  return titles
}

function describe(evidence: CharacterRelation[], titles: ReturnType<typeof profileTitles>):
  Pick<RelationPair, 'label' | 'tone' | 'sourceIntro'> {
  let relationship: ReturnType<typeof identity>
  let action: Pick<RelationPair, 'label' | 'tone'> | undefined
  for (const row of evidence) {
    const label = row.label.trim()
    const known = identity(label)
    if (known?.tone === 'family') return known
    relationship ??= known
    if (action) continue
    const conflict = conflictActions.exec(label)?.[1]
    const compact = Array.from(label).length <= 5 ? label : conflict || actions.exec(label)?.[1]
    if (compact) action = { label: compact, tone: conflict ? 'conflict' : 'interaction' }
  }
  if (relationship) return relationship
  const id = JSON.stringify([evidence[0].from, evidence[0].to].sort())
  const matches = new Map<string, string>()
  for (const { title, sourceIntro } of titles.get(id) ?? []) {
    for (const label of socialPairs) {
      if (title === label || (title.endsWith(label) && evidence.some(row => row.label.includes(label)))) {
        matches.set(label, sourceIntro)
      }
    }
  }
  if (matches.size === 1) {
    const [label, sourceIntro] = [...matches][0]
    return { label, sourceIntro, tone: 'interaction' }
  }
  return action || { label: evidence.length > 1 ? evidence.length + ' 条' : '互动', tone: 'interaction' }
}

/** Group only supplied evidence. Never materialize all possible co-appearances in the overview. */
function plotIndex(graph: CharacterGraph, sceneId = '', focus = '') {
  const buckets = new Map<string, Map<string, CharacterRelation[]>>()
  function add(key: string, other: string, relation: CharacterRelation) {
    if (focus && key !== focus) return
    const partners = buckets.get(key) ?? new Map<string, CharacterRelation[]>()
    const evidence = partners.get(other) ?? []
    evidence.push(relation)
    partners.set(other, evidence)
    buckets.set(key, partners)
  }
  for (const relation of graph.relations) {
    if (sceneId && sceneId !== relation.sceneId) continue
    add(relation.from, relation.to, relation)
    add(relation.to, relation.from, relation)
  }
  const compare = sceneOrder(graph)
  const titles = sceneId ? new Map() : profileTitles(graph)
  const index = new Map<string, RelationPair[]>()
  for (const key of focus ? [focus] : graph.roles.keys()) {
    const partners: RelationPair[] = []
    for (const [other, evidence] of buckets.get(key) ?? []) {
      evidence.sort((a, b) => compare(a.sceneId, b.sceneId))
      const scenes = [...new Set(evidence.map(item => item.sceneId))]
      partners.push({ other, ...describe(evidence, titles), scenes, evidence, fragments: new Map() })
    }
    partners.sort((a, b) => Number(b.tone === 'family') - Number(a.tone === 'family')
      || b.scenes.length - a.scenes.length || b.evidence.length - a.evidence.length
      || compare(a.scenes[0], b.scenes[0]))
    index.set(key, partners)
  }
  return index
}

export function overviewRelations(graph: CharacterGraph): Map<string, RelationPair[]> {
  return plotIndex(graph)
}

export function focusedRelations(graph: CharacterGraph, mode: GraphMode, sceneId: string, focus: string): RelationPair[] {
  if (!focus || !graph.roles.has(focus)) return []
  if (mode === 'relations') return plotIndex(graph, sceneId, focus).get(focus) ?? []
  const compare = sceneOrder(graph)
  const { edges } = projectCharacterGraph(graph, mode, sceneId, focus)
  return edges.map(edge => {
    const scenes = [...edge.scenes].sort(compare)
    const fragments = new Map<string, Set<string>>()
    let count = 0
    for (const id of scenes) {
      const parts = edge.fragments.get(id)
      if (!parts) continue
      fragments.set(id, parts)
      count += parts.size
    }
    const other = edge.from === focus ? edge.to : edge.from
    const label = mode === 'fragment' ? count + ' 段' : scenes.length + ' 场'
    const pair: RelationPair = { other, label, tone: 'common', scenes, evidence: [], fragments }
    return { pair, weight: count || scenes.length }
  }).sort((a, b) => b.weight - a.weight || compare(a.pair.scenes[0], b.pair.scenes[0])).map(({ pair }) => pair)
}
