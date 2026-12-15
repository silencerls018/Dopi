import type { DramaAsset, DramaLibrary } from './model'
import type { RawProject } from './originalBreakdownMerge'

export const characterIdentityRule = '每个明确的角色身份（role_key）只有一张基础形象。底图写本人五官、发型、体态、辨识特征和基础着装。同一人的别名仍使用同一身份。其他衣装或确需另做的外观状态在 look_edits 关联同一人的底图，资产第三列与 edit_prompt 只写相对图1的变化。伤妆、湿发等只写实际改变的部位。一般连续状态记入 rows.state，未变的长相、身材不再描述。'
export const basicPortraitRule = '普通人物底图采用单幅真人电影剧照。按该造型实际出场的原文选一个瞬间，写出所在环境、当下的动作或神情，以及适合这一刻的景别与现场光线。一个机位，一个连续画面，同一人物只出现一次。沿用角色长相和衣装，旧词中的人物参考图、站姿展示、纯色棚景和分栏排版不作为拍摄要求。没有场次依据时只用已知信息。写词 Skill 兼有剧照和设定图模板时选剧照。本次明确选定其他专用构图时按其要求交付。'
export const propSelectionRule = '只拆实际入画且因剧情线索、可读细节或跨镜连续性需要单独制作的道具。出现次数、被拿过或有特写都不能单独作为理由。普通陈设随空间，穿戴随造型，现有图能裁出则复用。一次出现的关键证物也可独立制作。没有关键道具可留空。'
export const propBreakdownRule = propSelectionRule + ' 本段没有需登记的道具时，assets.道具资产 写 []。没有道具的人物行写 "props":[]。摘句没有对应道具时，该条 source_check 的 props 省略或写 []。每件拟独立制作或拿不准的道具在 asset_versions.道具资产[标准名].production 填 {status:"independent" 或 "review",reason:"本剧具体用途，以及为什么随景制作不足或仍需确认"}。在对应场次 source_check 的 props 登记标准名与支持该用途的原句。'

export type PropProduction = { status: 'independent' | 'review'; reason: string; decision?: 'independent' | 'integrated'; hostId?: string }

export function isProductionAsset(asset: DramaAsset) {
  return !asset.archived && (!asset.propProduction || (asset.propProduction.decision ?? asset.propProduction.status) === 'independent')
}

export function propHosts(library: DramaLibrary, prop: DramaAsset) {
  return library.assets.filter(a => !a.archived && a.category !== 'prop' &&
    a.usages.some(use => prop.usages.some(u => u.sceneId === use.sceneId &&
      (!u.fragment || !use.fragment || u.fragment === use.fragment) &&
      (a.category === 'scene' || !u.roleKey || u.roleKey === use.roleKey))))
}

export function includedProps(hostId: string, assets: readonly DramaAsset[]) {
  return assets.filter(a => !a.archived && a.propProduction?.decision === 'integrated' && a.propProduction.hostId === hostId)
    .map(a => a.canonicalName)
}

export function includePropsInPrompt(asset: DramaAsset, assets: readonly DramaAsset[], prompt: string) {
  const props = includedProps(asset.id, assets)
  return props.length ? '随本图制作的物件：' + props.join('、') + '。\n' + prompt : prompt
}

export function decideProp(library: DramaLibrary, id: string, decision: NonNullable<PropProduction['decision']>, hostId?: string): DramaLibrary {
  const target = library.assets.find(a => a.id === id && !a.archived && a.category === 'prop')
  if (!target?.propProduction) throw new Error('道具清单已更新，请重新选择。')
  if (hostId && !propHosts(library, target).some(a => a.id === hostId)) throw new Error('所选场景或造型已变化，请重新选择。')
  const updated = { ...target, propProduction: { ...target.propProduction, decision, hostId: decision === 'integrated' ? hostId : undefined } }
  return { ...library, assets: library.assets.map(a => a === target ? updated : a) }
}

const isObject = (value: unknown): value is RawProject => !!value && typeof value === 'object' && !Array.isArray(value)

// Apply the fallback to new model deliveries only. Existing working tables keep their original inventory.
export function annotateModelProps(raw: RawProject, prior?: RawProject | null): RawProject {
  if (!isObject(raw.assets) || !Array.isArray(raw.assets.道具资产)) return raw
  const earlier = isObject(prior?.assets) && Array.isArray(prior.assets.道具资产) ? prior.assets.道具资产 : []
  const known = new Set(earlier.filter(Array.isArray).map(r => r[0]))
  const priorAliases = isObject(prior?.canon) && isObject(prior.canon.prop) ? prior.canon.prop : {}
  const aliases = isObject(raw.canon) && isObject(raw.canon.prop) ? { ...priorAliases, ...raw.canon.prop } : priorAliases
  const versions = raw.asset_versions ?? {}
  if (!isObject(versions)) return raw
  const specs = versions.道具资产 ?? {}
  if (!isObject(specs)) return raw
  const fallbacks: [string, RawProject][] = []
  for (const row of raw.assets.道具资产) {
    if (!Array.isArray(row) || typeof row[0] !== 'string' || known.has(row[0]) || Object.prototype.hasOwnProperty.call(aliases, row[0]) && aliases[row[0]] !== row[0]) continue
    const spec = Object.prototype.hasOwnProperty.call(specs, row[0]) ? specs[row[0]] : {}
    if (isObject(spec) && !spec.production) fallbacks.push([row[0], { ...spec, production: { status: 'review', reason: '' } }])
  }
  return fallbacks.length ? { ...raw, asset_versions: { ...versions, 道具资产: { ...specs, ...Object.fromEntries(fallbacks) } } } : raw
}

export function readPropProduction(value: unknown, hasEvidence: boolean): PropProduction | undefined {
  if (value === undefined) return
  const reason = isObject(value) && typeof value.reason === 'string' ? value.reason.trim() : ''
  return { status: isObject(value) && value.status === 'independent' && reason && hasEvidence ? 'independent' : 'review', reason }
}
