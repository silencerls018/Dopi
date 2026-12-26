import {
  readVisualProfile, visualKeys, visualObject, visualQuoteLimit, visualText,
  type DramaVisualProfile, type VisualField, type VisualKey,
} from './visualProfile'
import { verifiedPaletteId } from './palette/recommend'

export const visualBreakdownGuide = [
  '只使用当前剧本的创作依据。可在 meta.visual_profile 按需登记 era（全剧时代与地域）、world（世界观）、genre（题材）、art（美术风格）、wardrobe（服装材质体系）、architecture（空间建筑体系）、camera（摄影质感）、avoid（排除元素）。',
  '每项为 {value:"简洁中文",en:"与 value 对应的英文短语，供英文提示词使用",source:"fact 或 inference",quote:"本段原文连续摘句"}。原文明确才用 fact，推断用 inference。只登记全剧通用要求，不把某个人、场景或闪回的细节推广到全剧。缺依据省略，quote 不超过 180 字。不得沿用示例的时代、风格或模型参数。',
  '有明确依据时在 roles 的相应人物填写 faction（阵营）、identity_features（辨识特征）、age_stage（年龄阶段）。同一人物跨阶段时用不同的资产标准名，在 asset_versions.人物资产[标准名] 填 age_stage 与 identity_features。均为可选短文本，拿不准时省略，不凭姓名推断。',
].join('')

const fieldForLabel: Record<string, VisualKey> = {
  时代: 'era', 年代: 'era', 时代背景: 'era', 时代与地域: 'era', 故事背景: 'era',
  世界观: 'world', 世界设定: 'world', 题材: 'genre', 影片类型: 'genre', 剧集类型: 'genre',
  美术风格: 'art', 视觉风格: 'art', 画风: 'art', 美术设定: 'art',
  服装体系: 'wardrobe', 服装材质: 'wardrobe', 服装风格: 'wardrobe',
  空间建筑: 'architecture', 建筑体系: 'architecture', 建筑风格: 'architecture',
  摄影风格: 'camera', 摄影质感: 'camera', 摄影要求: 'camera',
  排除元素: 'avoid', 排除项: 'avoid', 禁用元素: 'avoid',
  era: 'era', period: 'era', 'time and place': 'era', world: 'world', genre: 'genre',
  'art direction': 'art', 'art style': 'art', 'visual style': 'art', wardrobe: 'wardrobe', costumes: 'wardrobe',
  architecture: 'architecture', cinematography: 'camera', 'camera style': 'camera', exclusions: 'avoid', avoid: 'avoid',
}

type Fields = NonNullable<DramaVisualProfile['fields']>

function normalizedExcerpt(text: string) {
  return text.replace(/\s+/gu, ' ').trim()
}

/** Parse explicit art-direction notes locally. Ordinary scene detail is not a project-level art direction. */
export function extractVisualProfile(script: string, model?: unknown): DramaVisualProfile {
  const fields: Fields = {}
  const source = normalizedExcerpt(script)
  if (!source) return {}
  const heading = /(?:^|[\n\r;；。])[ \t#*]*[【[]?([\p{Script=Han}]{2,9}|[a-z][a-z ]{1,24})[】\]* \t]*[：:][ \t*]*([^\r\n;；。]+)/giu
  for (const match of script.matchAll(heading)) {
    const label = match[1].trim().toLowerCase()
    if (!Object.hasOwn(fieldForLabel, label)) continue
    const key = fieldForLabel[label]
    const value = visualText(match[2].replace(/\*+$/u, ''), visualQuoteLimit - 18)
    const quote = visualText(match[0].replace(/^[;；。]/u, ''), visualQuoteLimit)
    if (key && value && quote && !fields[key] && !/^(?:未定|待定|未知|待确认|未说明|无)$/u.test(value)) {
      fields[key] = { value, quote, source: 'fact' }
    }
  }
  // Suggestions from the model require an exact quote in this unit. Model-provided locks,
  // colors and arbitrary fields never cross this boundary. Only a catalog ID
  // on an evidenced genre/art field can influence the default.
  const suggested = visualObject(model)
  for (const key of visualKeys) {
    const item = visualObject(suggested[key])
    const value = visualText(item.value)
    const en = visualText(item.en)
    const quote = visualText(item.quote, visualQuoteLimit)
    if (!value || !quote || !source.includes(quote) || (item.source !== 'fact' && item.source !== 'inference')) continue
    if (fields[key] && fields[key]?.value !== value) continue
    const fact = item.source === 'fact' && quote.includes(value)
    const paletteId = (key === 'genre' || key === 'art') && verifiedPaletteId(item.paletteId)
    fields[key] = { value, quote, source: fact ? 'fact' : 'inference', ...(en && { en }), ...(paletteId && { paletteId }) }
  }
  // A cue in the story can support a suggestion. Never assert that a period is certain
  // just because a scene mentions a historical character, artifact or title.
  const cues = script.split(/[\r\n。！？;；]/u).map(line => line.trim()).filter(line =>
    line && !/(?:闪回|回忆|插叙|梦境|禁止|避免|不含|并非|不应|排除|不要|不是|不得|禁用|反例|参考示例)/u.test(line))
  const infer = (key: VisualKey, pattern: RegExp, suggestion?: string) => {
    if (fields[key]) return
    for (const line of cues) {
      const found = line.match(pattern)
      if (!found) continue
      const at = Math.max(0, (found.index ?? 0) - 22)
      const quote = normalizedExcerpt(line.slice(at, at + 84))
      const value = suggestion || found[0]
      fields[key] = { value, quote, source: 'inference' }
      return
    }
  }
  infer('era', /(?:公元前\s*)?(?:1\d{3}|2\d{3})\s*年(?:[，,、·\s]+[\p{Script=Han}]{2,6}(?=[，。,\s·]|$))?/u)
  infer('era', /(?:现代都市|当代都市|近未来|民国时期|唐朝|唐代|盛唐|大唐|明朝|清朝|宋朝|汉朝)(?:的)?(?:长安|汴京|临安|京城|洛阳)?/u)
  infer('genre', /科幻|星际舰队|太空殖民|宇宙飞船/u, '科幻')
  infer('genre', /急诊科|急诊医生|急诊分诊台|手术室|医护人员/u, '医疗剧')
  infer('genre', /宫廷|皇宫|古装|皇城/u, '古装剧')
  infer('art', /水彩绘本|水彩画|国风水墨|胶片写实|写实电影风格/u)
  infer('camera', /柔和的自然光|冷白色灯光|逆光剪影|低饱和度|胶片颗粒/u)
  return Object.keys(fields).length ? { fields } : {}
}

function shouldReplace(before: VisualField | undefined, next: VisualField, mode: 'segment' | 'import' | 'user') {
  if (!before) return true
  if (before.locked) return false
  if (mode === 'user') return true
  if (before.source === 'manual') return false
  if (before.source !== next.source) return next.source === 'fact'
  return mode === 'import' || (before.value === next.value && ((!before.en && next.en) || (!before.paletteId && next.paletteId)))
}

/** Auto-import is conservative. Explicitly applying a fresh extraction may replace unlocked edits. */
export function updateVisualAnalysis(previous: DramaVisualProfile | undefined, incoming: DramaVisualProfile | undefined,
  mode: 'segment' | 'import' | 'user' = 'import'): DramaVisualProfile | undefined {
  const fields: Fields = { ...previous?.fields }
  for (const key of visualKeys) {
    const next = incoming?.fields?.[key]
    if (!next?.quote || !next.value || next.source === 'manual') continue
    const before = fields[key]
    if (!shouldReplace(before, next, mode)) continue
    fields[key] = before && before.value === next.value ? {
      ...next, ...(!next.en && before.en && { en: before.en }),
      ...(!next.paletteId && before.paletteId && { paletteId: before.paletteId }),
    } : next
  }
  return Object.keys(fields).length ? { ...previous, fields } : previous
}

/** Convert persisted metadata to validated fields; arbitrary imported JSON cannot supply project locks. */
export function importedVisualProfile(value: unknown) {
  const parsed = readVisualProfile({ fields: value })
  for (const key of visualKeys) {
    const item = parsed?.fields?.[key]
    if (item) delete item.locked
  }
  return updateVisualAnalysis(undefined, parsed)
}
