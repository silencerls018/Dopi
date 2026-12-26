import type { DramaAsset, DramaLibrary } from '../model'
import type { DramaVisualProfile, VisualField } from '../visualProfile'
import { cinematicPalettePack, readDramaPalette, type DramaPalette, type PaletteEntry, type PalettePack } from './index'

export type PaletteAdvice = { choice: DramaPalette; basis: string; origin: 'agent' | 'style' }

const rows = cinematicPalettePack.rows
const known = new Set(rows.map(row => row.id))
export function verifiedPaletteId(id: unknown) {
  return typeof id === 'string' && known.has(id) ? id : undefined
}

// Share a bounded vocabulary with both breakdown entry points. Neither source text nor
// the model can supply arbitrary color values, locks or instructions for the image model.
export function paletteGuide(raw: unknown) {
  const fields = (raw as { meta?: { visual_profile?: Record<string, VisualField> } } | undefined)?.meta?.visual_profile
  if (verifiedPaletteId(fields?.art?.paletteId) || verifiedPaletteId(fields?.genre?.paletteId)) return ''
  return '在有全剧依据时，根据题材、美术和时代选一套统一配色。在 visual_profile 的 art 或 genre 对象里加 paletteId（字符串），沿用同一条原文 quote。不要按单场天气选色，不改人物、服装或道具的固有颜色。不确定可不填。可选编号和风格：' +
    rows.map(row => row.id + ' ' + row.name + (/^\d/.test(row.id) ? ' ' + row.tags : '')).join('；')
}

// Synonyms link a project description to the catalog's tags. Names and tags of imported
// palettes participate in the same ranking without requiring any hard-coded IDs.
const families = [
  /奇幻|魔幻|神话|魔法|精灵|fantasy|mythic|mythology/i,
  /山林|荒野|猎手|森林|林间|woodland|forest|wilderness/i,
  /科幻|星际|机甲|宇宙|太空|赛博|未来|sci[- ]?fi|futuristic|science fiction/i,
  /冷峻|清冽|冰雪|冰层|凛冬|霜冻|严寒|冷色|icy|frost|winter/i,
  /浪漫|爱情|恋爱|romance|romantic/i,
  /古装|古风|国风|唐朝|宫廷|东方古典|中国古典|武侠|仙侠|wuxia/i,
  /水墨|写意|素绢|国画|ink wash/i,
  /动画|绘本|动漫|卡通|明快|童话|anime|animation|storybook/i,
  /纪实|写实|现实主义|纪录片|documentary|realism/i,
  /怀旧|年代剧|民国|复古|vintage|nostalgia|period drama/i,
  /悬疑|惊悚|恐怖|黑色电影|暗花|犯罪|thriller|noir|horror/i,
  /纯黑白|黑白片|黑白电影|monochrome|black and white/i,
  /哥特|古典人像|烛光|城堡|gothic|candlelight/i,
  /海风|夜景|深海|蓝夜|海洋|night|ocean/i,
  /华丽|皇室|奢华|金漆|royal|ornate/i,
]
function affinity(text: string, row: PaletteEntry) {
  const tags = row.name + ' ' + row.tags + ' ' + row.group
  const exact = text.toLowerCase().includes(row.name.toLowerCase()) && row.name.length > 1
  const matches = families.filter(pattern => pattern.test(text) && pattern.test(tags)).length
  const tokens = new Set(tags.toLowerCase().match(/[\u3400-\u9fff]{2,}|[a-z]{3,}/g))
  const shared = [...tokens].filter(token => text.toLowerCase().includes(token)).length
  return (exact ? 25 : 0) + 5 * matches + shared * 2
}

function fieldText(field?: VisualField) {
  return [field?.value, field?.en].filter(Boolean).join(' ')
}

export function rankPalettes(pack: PalettePack, profile?: DramaVisualProfile, asset?: DramaAsset) {
  const fields = profile?.fields
  const context = [asset?.category === 'character' ? '人像' : '', asset?.name, asset?.variant].filter(Boolean).join(' ')
  const weights = [
    [!fields ? profile?.autoPalette?.basis || '' : '', 4],
    [fieldText(fields?.genre), 6], [fieldText(fields?.art), 5], [fieldText(fields?.world), 2],
    [fieldText(fields?.era), 2], [fieldText(fields?.camera), 1], [context, 1],
  ] as const
  const cues = weights.filter(([text]) => !!text)
  const anchor = profile?.palette
  return pack.rows.map(row => ({
    row, score: cues.reduce((sum, [text, weight]) => sum + weight * affinity(text, row), 0),
    distance: anchor ? colorDistance(row, anchor) : 0,
  })).sort((a, b) => b.score - a.score || a.distance - b.distance)
}

// For equally relevant alternatives, keep the current shadow, midtone and highlight
// colors close. This also maps a built-in recommendation onto an imported shelf.
function colorDistance(row: PaletteEntry, target: DramaPalette) {
  return target.colors.reduce((total, color, i) => {
    const sample = row.colors.find(c => c.role === color.role) ?? row.colors[Math.min(i, row.colors.length - 1)]
    return total + [1, 3, 5].reduce((sum, at) => sum + (parseInt(color.hex.slice(at, at + 2), 16) -
      parseInt(sample.hex.slice(at, at + 2), 16)) ** 2, 0)
  }, 0)
}

function nearest(pack: PalettePack, target: DramaPalette) {
  return pack.rows.map(row => ({ row, distance: colorDistance(row, target) })).sort((a, b) => a.distance - b.distance)[0]?.row
}

export function paletteAdvice(profile?: DramaVisualProfile, pack = cinematicPalettePack): PaletteAdvice | undefined {
  if (!profile || profile.noPalette || profile.palette || profile.paletteLocked) return
  const fields = profile.fields
  const hints = [fields?.art, fields?.genre]
  const manual = hints.some(f => f?.source === 'manual')
  const suggested = !manual && hints.find(f => f?.source !== 'manual' && f?.quote && verifiedPaletteId(f.paletteId))
  const agent = suggested && rows.find(row => row.id === suggested.paletteId)
  const basis = [fields?.genre, fields?.art, fields?.world, fields?.era, fields?.camera]
    .map(item => item?.value).filter(Boolean).join(' · ').slice(0, 180)
  if (!basis || !pack.rows.length) return
  if (profile.autoPalette?.basis === basis && profile.autoPalette.origin === (agent ? 'agent' : 'style') &&
      (!agent || profile.autoPalette.choice.skillId !== cinematicPalettePack.id || profile.autoPalette.choice.id === agent.id)) return profile.autoPalette
  const ranked = rankPalettes(pack, profile)[0]
  const best = agent && (pack.id === cinematicPalettePack.id ? pack.rows.find(r => r.id === agent.id) : undefined)
  const fallback = pack === cinematicPalettePack ? ranked : rankPalettes(cinematicPalettePack, profile)[0]
  const anchor = agent || (fallback?.score ? fallback.row : undefined)
  const row = best || (ranked?.score && !agent ? ranked.row : anchor && nearest(pack, anchor))
  const choice = readDramaPalette(row)
  return choice ? { choice, basis, origin: agent ? 'agent' : 'style' } : undefined
}

// A pre-profile master table may already contain the same project style in multiple
// built-in prompts. Never use a single scene's prose, a user's edits or custom Skills.
export function sharedStyle(library: DramaLibrary): DramaVisualProfile | undefined {
  const styles = new Set<string>()
  let count = 0
  for (const asset of library.assets) {
    if (asset.archived || asset.userDeleted || asset.writingProfile?.mode !== 'builtin') continue
    const lead = asset.sourcePrompt?.match(/\bfilm still\.\s*([^"\n.]{4,110})\.\s*"/i)?.[1]
    if (lead) { styles.add(lead); count++ }
  }
  if (count < 2 || styles.size !== 1) return
  const value = [...styles][0]
  return { fields: { genre: { value, source: 'inference', quote: value } } }
}
