import type { DramaAsset, DramaScene } from './model'
import { isProductionAsset } from '../../../electron/shared/drama/productionRules'
import { inspectDramaPromptText } from '../../../electron/shared/drama/promptLanguage'

export type SceneVariantEvidence = { kind: '布景' | '光线' | '天气' | '人流'; text: string }
export type SceneVariant = { asset: DramaAsset; label: string; sceneIds: string[]; evidence: SceneVariantEvidence[] }
export type SceneVariantGroup = { id: string; name: string; versions: SceneVariant[] }

// These cues are used only to find comparable passages. The UI displays the verbatim excerpt.
const objects = [
  /石板|\b(?:slabs?|flagstones?)\b/iu, /门|\b(?:doors?|gates?)\b/iu,
  /窗|\b(?:windows?|shutters?)\b/iu, /抽屉|暗屉|\bdrawers?\b/iu,
  /箱|柜|\b(?:chests?|boxes|box|cabinets?)\b/iu, /幕布|帘|\bcurtains?\b/iu,
  /餐桌|桌[上面]?|\btables?\b/iu,
  /书册|书本|薄册|\b(?:books?|notebooks?|ledgers?)\b/iu,
]
const physicalStates = { position: [
  /半露|半掩|半开|微开|\b(?:half[- ](?:open|exposed|visible)|ajar|part(?:ly|ially) (?:exposed|open|visible))\b/iu,
  /合拢|合上|关上|紧闭|关闭|封闭|垂下|放下|\b(?:closed|shut|sealed|lowered)\b/iu,
  /露出|敞开|打开|开启|摊开|揭开|拉起|升起|\b(?:open(?:ed)?|exposed|uncovered|raised)\b/iu,
], condition: [
  /完好|完好无损|完整无损|\b(?:intact|undamaged|unbroken)\b/iu,
  /损毁|毁坏|破损|破碎|断裂|坍塌|倒塌|破裂|\b(?:damaged|shattered|broken|collapsed)\b/iu,
], contents: [
  /摆满|堆满|盛满|装满|铺满|\b(?:piled high|filled with|full of|loaded with)\b/iu,
  /空空|空置|已清空|空无一物|\b(?:empty|emptied|bare)\b/iu,
], arrangement: [
  /收拾整齐|摆放整齐|已摆好|\b(?:neatly set|set for dinner)\b/iu,
  /只剩|仅剩|留有残羹|\b(?:holds? only|covered in leftovers)\b/iu,
] }
const weather = [
  /小雨|大雨|细雨|暴雨|雨幕|下着雨|\b(?:drizzle|downpour|raining|rainfall|heavy rain|light rain|rain falls|in the rain)\b/iu,
  /小雪|大雪|暴雪|飘雪|雪花纷飞|\b(?:snowfall|snowing|blizzard)\b/iu,
  /晴朗|晴空|天晴|\b(?:clear skies|cloudless)\b/iu,
  /浓雾|大雾|雾气弥漫|\b(?:thick fog|fogbound|dense fog)\b/iu,
]
const crowd = [
  /人群拥挤|挤满(?:了)?(?:人|观众|乘客)|座无虚席|拥挤的人群|\b(?:packed with (?:people|spectators)|crowded|standing room only)\b/iu,
  /空无一人|空场|空荡无人|\b(?:deserted|devoid of people)\b/iu,
]
const lighting = [
  /月光|月色|\b(?:moonlight|moonlit)\b/iu, /烛光|烛火|\b(?:candlelight|candlelit)\b/iu,
  /晨光|曙光|\b(?:dawn light|morning (?:sun|light)|first light)\b/iu,
  /斜阳|夕照|夕阳|落日余晖|\b(?:setting sun|sunset|evening sunlight)\b/iu,
  /阳光|日光|天光|自然光|\b(?:sunlight|daylight|sunlit|natural light)\b/iu,
  /暖灯|灯照明|灯投下|顶灯从|灯全开|\b(?:lamplight|lit by (?:a |the )?(?:lamp|overhead)|fluorescent lighting)\b/iu,
  /屏幕冷?光|\b(?:screen glow|glow from (?:a |the )?screen)\b/iu,
]
type Cue = { axis: string; value: number; quote: string }

function physicalSubject(body: string, state: RegExpExecArray) {
  const before = body.slice(0, state.index)
  const after = body.slice(state.index + state[0].length)
  const nearby = objects.filter(object => {
    const left = object.exec(before), right = object.exec(after)
    // Other nouns between an object and its predicate can change which object the passage describes.
    return (left && /^(?:[\s已正仍然经被是着完全上下里内中]*|\s+(?:is|was|stands?|remains?|lies?)\s+)$/iu.test(before.slice(left.index + left[0].length))) ||
      (right && /^(?:[\s了着的那这扇块三角形]*|\s+(?:(?:the|a|an)\s+)?)$/iu.test(after.slice(0, right.index)))
  })
  if (nearby.length === 1) return nearby[0].source
  // Follow the same noun next to a state verb even when the object is specific to this screenplay.
  const subject = before.replace(/(?:已经|仍然|依旧|完全|尚且|已|仍|被|：|:|状态|状况|\b(?:is|are|was|were|stands?|remains?))\s*$/giu, '').trimEnd()
  const anchor = /([\p{Script=Han}]{2}|\b[a-z]{3,})$/iu.exec(subject)?.[1]?.toLowerCase()
  return anchor && !/^(?:看似|显得|表面|一处|此处|里面|这里|明显|色的|呈现|seems?|looks?|also|still|partly|completely)$/iu.test(anchor) ? anchor : undefined
}

function visualCues(prompt: string): Cue[] {
  const versions = inspectDramaPromptText(prompt)
  if (versions.kind === 'ambiguous') return []
  const source = versions.kind === 'pair' ? versions.zh : versions.text
  // Keep offsets in the source while ignoring dialogue, printed text, code and model arguments.
  const literals = /```[\s\S]*?(?:```|$)|`[^`\n]*`|"[^"\n]*"|“[^”]*”|「[^」]*」|『[^』]*』|‘[^’]*’|(?<![\p{L}\d])'[^'\n]+'(?![\p{L}\d])|(?:^|\s)--[a-z][\w-]*[^\r\n]*/giu
  const masked = source.replace(literals, value => ' '.repeat(value.length))
  const negative = /(?:^|[。；;，,\r\n])\s*[#*\s]*(?:negative prompt|负向提示词|反向提示词|负面提示词)(?=\s*[:：（(\n]|\s*$)/iu.exec(masked)
  const positive = masked.slice(0, negative?.index ?? masked.length)
  const cues: Cue[] = []
  for (const part of positive.matchAll(/[^。！？；;，,\r\n.!?]+/gu)) {
    const body = part[0]
    if (/不要|避免|禁止|并未|没有|不见|未见|无法|\b(?:avoid|without|not|never|no)\b/iu.test(body)) continue
    const quote = source.slice(part.index, part.index + body.length).trim()
    if (!quote || quote.length > 180) continue
    for (const [dimension, states] of Object.entries(physicalStates)) {
      const value = states.findIndex(pattern => pattern.test(body))
      if (value < 0) continue
      const subject = physicalSubject(body, states[value].exec(body)!)
      if (subject) cues.push({ axis: dimension + ':' + subject, value, quote })
    }
    for (const [axis, values] of Object.entries({ weather, crowd, light: lighting })) {
      const value = values.findIndex(pattern => pattern.test(body))
      if (value >= 0) cues.push({ axis, value, quote })
    }
  }
  return cues
}

function addEvidence(versions: SceneVariant[]) {
  const byVersion = versions.map(v => visualCues(v.asset.prompt))
  for (const [i, version] of versions.entries()) {
    const comparable = byVersion[i].filter(cue => {
      const shares = (other: Cue) => other.axis === cue.axis && other.value === cue.value
      // If both versions mention the same cue, a paraphrase or reordered template proves no change.
      return byVersion.some((others, j) => j !== i && !others.some(shares) &&
        others.some(other => other.axis === cue.axis && other.value !== cue.value))
    })
    const candidates = [comparable.find(cue => cue.axis.includes(':')), ...['weather', 'crowd', 'light'].map(axis => comparable.find(cue => cue.axis === axis))]
    for (const cue of candidates) {
      if (!cue || version.evidence.some(item => item.text === cue.quote)) continue
      const kind = cue.axis === 'weather' ? '天气' : cue.axis === 'crowd' ? '人流' : cue.axis === 'light' ? '光线' : '布景'
      version.evidence.push({ kind, text: cue.quote })
      if (version.evidence.length === 2) break
    }
  }
}

const byScene = new Intl.Collator('zh-CN', { numeric: true }).compare

export function buildSceneVariantGroups(assets: readonly DramaAsset[], scenes: readonly DramaScene[] = [], category: 'scene' | 'prop' = 'scene'): SceneVariantGroup[] {
  const sceneOrder = new Map(scenes.map((scene, index) => [scene.id, index]))
  const compareScenes = (a: string, b: string) =>
    (sceneOrder.get(a) ?? Infinity) - (sceneOrder.get(b) ?? Infinity) || byScene(a, b)
  const groups = new Map<string, SceneVariantGroup>()
  for (const asset of assets) {
    if (asset.category !== category || !isProductionAsset(asset) || !asset.subjectId || !asset.subject) continue
    const group = groups.get(asset.subjectId) ?? { id: asset.subjectId, name: asset.subject, versions: [] }
    const canonicalVariant = /[（(]([^()（）]+)[)）]$/u.exec(asset.canonicalName)?.[1]
    const label = asset.name !== asset.sourceName ? asset.name : asset.variant || canonicalVariant || asset.canonicalName || asset.name
    const sceneIds = [...new Set(asset.usages.map(use => use.sceneId).filter(Boolean))].sort(compareScenes)
    group.versions.push({ asset, label, sceneIds, evidence: [] })
    groups.set(group.id, group)
  }
  const multiple = [...groups.values()].filter(group => group.versions.length > 1)
  for (const group of multiple) {
    group.versions.sort((a, b) => a.sceneIds.length && b.sceneIds.length ? compareScenes(a.sceneIds[0], b.sceneIds[0])
      : Number(!a.sceneIds.length) - Number(!b.sceneIds.length))
    if (category === 'scene') addEvidence(group.versions)
    for (const version of group.versions) {
      if (!version.asset.variant && version.label === group.name) version.label = '初始状态'
    }
  }
  return multiple
}
