import type { DramaAsset } from './model'
import { isWardrobeEdit, wardrobePrefix, withWardrobeIdentity } from './wardrobeEdit'
import { describesNewClothes, missingWardrobe, resolveWardrobeContext, unspecifiedClothes, wardrobePromptIssue, type WardrobeContext } from './wardrobeContext'

export function continuityLabel(text: string) {
  const label = text.replace(/^有\s*[｜|]\s*/, '').trim()
  return /^(?:无|无变化|无明显变化|同前|同上|未变化)[。.]?$/.test(label) ? '' : label
}

const unknown = /未(?:交代|说明|明确|描述|提及|给出|指定|知)|没有交代|不详|不明|待定|待补|待确认|预留|暂无|无法判断/u
const carried = /^(?:同前|同上|同一|沿用|承接|延续|保持)(?:第?[\d一二三四五六七八九十-]+[场集]?)?(?:上[一个]?[场集段]|前[一场集段]|原有|之前|此前|原)?(?:的)?(?:.{0,8}造型|衣着|服装|装束|状态|不变)?$/u

function details(text: string, name: string) {
  return continuityLabel(text).split(/[。；;\n]+/u)
    .flatMap(part => unknown.test(part) ? part.split(/[，,]/u) : [part])
    .map(part => part.trim().replace(/[，,]\s*(?:承接|延续)第[\d一二三四五六七八九十-]+[集场]$/u, ''))
    .filter(part => part && part !== name && !unknown.test(part) && !carried.test(part) && continuityLabel(part))
}

export function isUnwrittenLook(asset: DramaAsset) {
  return asset.category === 'character' && asset.dependencies.length === 1 && !!asset.usages.length &&
    !asset.archived && !asset.userDeleted && !asset.identityReview && !asset.prompt.trim() &&
    !asset.sourcePrompt.trim() && !asset.statePrompts?.length
}

// A breakdown records what changes between looks. Keep that separate from
// authored generation text, saved Skill outputs and this run's overrides.
export function characterLookDraft(asset: DramaAsset, assets: readonly DramaAsset[] = []): (WardrobeContext & { wardrobe: boolean }) | undefined {
  if (!isUnwrittenLook(asset)) return
  return breakdownLook(asset, assets, asset.dependencies[0].editPrompt)
}

function breakdownLook(asset: DramaAsset, assets: readonly DramaAsset[], editPrompt?: string) {
  const wardrobe = isWardrobeEdit(asset)
  const finish = (text: string, prefix = '') => {
    const resolved = resolveWardrobeContext(asset, text, assets)
    const wardrobeIssue = resolved.wardrobeIssue || ((wardrobe || asset.outfitSuggestions?.length) &&
      unspecifiedClothes(asset, resolved.prompt) ? missingWardrobe : undefined)
    return { wardrobe, ...(wardrobeIssue && { wardrobeIssue, remainder: resolved.prompt }),
      prompt: resolved.prompt && (wardrobe ? withWardrobeIdentity(resolved.prompt) : prefix + resolved.prompt) }
  }
  if (editPrompt?.trim()) return finish(editPrompt.trim())
  const parts = new Set<string>()
  // The same wardrobe is often paraphrased once per shot. Take the first
  // concrete description and preserve the recorded changes, never dialogue.
  let description: string[] | undefined
  for (const usage of asset.usages) {
    const fit = details(usage.fit, asset.canonicalName)
    if (!fit.length) continue
    if (/沿用|承接|延续|同前|同上/u.test(fit.join(''))) {
      description ??= fit
      continue
    }
    description = fit
    break
  }
  for (const item of description ?? []) parts.add(item)
  if (!wardrobe) {
    const key = (s: string) => s.replace(/(?:出现|浮现|显现|呈现)|[\s，、,]/gu, '')
    const described = new Set(Array.from(parts, key))
    for (const usage of asset.usages) {
      for (const item of details(usage.state, asset.canonicalName)) {
        const extra = item.split(/[，,]/u).filter(part => {
          const value = key(part)
          if (!value || described.has(value)) return false
          described.add(value)
          return true
        })
        if (extra.length) parts.add(extra.join('，'))
      }
    }
  }
  if (!parts.size && !asset.usages.some(use => unknown.test(use.fit))) {
    for (const item of details(asset.variant, asset.canonicalName)) parts.add(item)
  }
  if (!parts.size) return
  const prefix = '沿用图1的角色原型和构图，按以下要求调整造型。'
  return finish([...parts].join('。') + '。', prefix)
}

// A fresh, explicit direction replaces a breakdown suggestion. An attachment can
// supply the missing clothes, but it does not cancel known changes such as shoes.
export function lookRequirement(asset: DramaAsset, assets: readonly DramaAsset[], note?: string, clothing = false) {
  const look = characterLookDraft(asset, assets)
  if (clothing) {
    // Photos replace previous outfits. Keep only independently specified script
    // changes from a look with missing clothes, never an earlier written prompt.
    const remainder = note === undefined && isWardrobeEdit(asset)
      ? look?.remainder ?? breakdownLook(asset, assets)?.remainder : undefined
    const text = note ?? (remainder && !describesNewClothes(remainder) ? remainder : '')
    return { look, text, issue: wardrobePromptIssue(asset, text, assets) }
  }
  const partial = !look && (isWardrobeEdit(asset) || asset.outfitSuggestions?.length) && unspecifiedClothes(asset)
    ? resolveWardrobeContext(asset, asset.prompt, assets) : undefined
  const text = note ?? look?.prompt ?? partial?.prompt ?? ''
  // The slot is displayed only in the editor. Removing it deliberately can
  // leave exactly the known script text, e.g. "穿高跟鞋". Honor that edit.
  const request = note?.trim().replace(wardrobePrefix, '')
  // A partial replacement may leave a dangling verb or an empty list item.
  const supplied = request && /[\p{L}\p{N}]/u.test(request) && !/(?:换上\s*(?:[，,。]|$)|[。；，,]\s*[，,、])/u.test(request)
  const unresolved = !supplied && (look?.wardrobeIssue || partial && (partial.wardrobeIssue || missingWardrobe))
  return { look, text, issue: unresolved || wardrobePromptIssue(asset, text, assets) }
}
