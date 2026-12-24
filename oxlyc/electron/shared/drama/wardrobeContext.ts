import type { DramaAsset, DramaUsage } from './model'
import { unfinishedOutfit } from './outfitSlot'

// A script location or an owner's name is not a visual reference. Only infer clothing
// from a matching role and explicit garment evidence, never from the currently viewed photo.
const garment = /(?:工装衬衫|衬衫|衬衣|上衣|西装|西服|套装|夹克|风衣|大衣|外套|毛衣|披肩|斗篷|长袍|卫衣|背心|马甲|内衣|睡衣|浴袍|礼服|婚纱|校服|制服|比基尼|旗袍|连衣裙|裙|裤|T恤|工装)/iu
const apparel = /(?:衣服|衣着|衣装|服装|外衣|衣裳|装束|穿搭|外出服|装扮|造型|行头|着装)/u
const uncertain = /未(?:交代|说明|明确|描述|提及|给出|指定|知)|没有交代|不详|不明|待定|待补|待确认|预留|暂无|无法判断/u
const arrival = /(?:来时|来之前|来这里时|刚来|到来时|抵达|到达|进门|入场|入店|进场|初登场)/u
const relative = /(?:换回|穿回|恢复|换上|换成|改穿|改回|重新穿上|穿上|沿用|同|保持|保留)?(?:了)?(?:她|他)?(?:自己|原来|原先|原本|之前|此前|来时|来的时候|来之前|刚来时|抵达时|到达时|进门时|出场时|出门时|上(?:一)?[场集]|前一[场集]|第?[\d一二三四五六七八九十-]+[场集]|\d+-\d+)(?:穿着?|所穿)?(?:的)?(?:那|这)?(?:一)?(?:套|件|身)?(?:衣服|衣着|衣装|服装|外衣|衣裳|装束|穿搭|外出服|装扮|造型|行头|着装)|(?:换回|穿回|恢复)(?:了)?(?:原装|常服|衣服|外衣|服装|原造型|原来的那身)/u
const vagueEnglish = /\b(?:the |her |his |their )?(?:original|previous|earlier|arrival) (?:outfit|clothes|clothing|attire)\b|\b(?:clothes|outfit) (?:she|he|they) (?:came|arrived) in\b/iu
const namedEnglish = /\b(?!(?:Men|Women|Children|Girl|Boy|Man|Woman|Kid|Lady)['’])[A-Z][a-z]{2,}(?:['’]s) (?:(?:work|dress|denim|leather) )?(?:shirt|jacket|coat|suit|outfit|clothes|uniform)\b/u
export const missingWardrobe = '没查到这套衣服的具体款式。请补充穿什么，或添加服装参考图。'
const missingArrival = '来时穿的是哪套衣服？请补充衣服款式，或添加服装参考图。'
const ownerIssue = '请把衣服主人的名字改成具体衣物，或添加服装参考图。'
const literal = /(“[^”\n]+”|「[^」\n]+」|"[^"\n]+")/gu

function usable(asset: DramaAsset) {
  return asset.category === 'character' && !asset.archived && !asset.userDeleted && !asset.identityReview
}

function namesFor(asset: DramaAsset) {
  const names = [asset.subject, ...asset.usages.map(row => row.roleName)]
  return [...new Set(names.filter(Boolean).flatMap(name => [name, name.split(/[·•・\s]/u)[0]]))].filter(name => name.length >= 2)
}

function ownerNames(assets: readonly DramaAsset[], text: string) {
  if (!text.includes('的') || !(garment.test(text) || apparel.test(text))) return []
  const names = new Set<string>()
  for (const other of assets) {
    if (other.category !== 'character') continue
    // Recognise a retired or disputed name, but never borrow facts from that card.
    for (const name of namesFor(other)) if (text.includes(name + '的')) names.add(name)
  }
  return [...names].sort((a, b) => b.length - a.length)
}

function earlier(use: DramaUsage, target: DramaAsset) {
  const id = target.usages[0]?.sceneId
  return id && /^\d+(?:[-.]\d+)*$/u.test(id) && /^\d+(?:[-.]\d+)*$/u.test(use.sceneId)
    && use.sceneId.localeCompare(id, 'zh-CN', { numeric: true }) < 0
}

// Only copy short clothing phrases from structured fields. Quotes, dialogue, a
// production label or an arbitrary earlier outfit do not establish what was worn.
function visibleClothes(text: string) {
  return text.split(/[，,；;。\n]/u).map(item => item.trim()
    .replace(/^(?:来时|刚来时|抵达时|到达时|进门时|入场时|初登场时?)?[：:]?(?:上身|下身|身上|外面|里面)?(?:身穿|穿着|穿上|穿|着|换上|换成|外搭|披着|披上)?/u, ''))
    .filter(item => item.length <= 32 && garment.test(item) && !uncertain.test(item) && !relative.test(item)
      && !/沿用|承接|延续|同前|同上|上一|第.+场|[“”「」]|披上|脱掉|脱下|换回|借|还给|没有|未穿|不是|不穿|拿着|手持|拎着|放下/u.test(item))
}

function earlierOutfit(asset: DramaAsset, assets: readonly DramaAsset[], reference: string) {
  if (!asset.subjectId || !usable(asset)) return
  const scene = reference.match(/\d+(?:[-.]\d+)*/u)?.[0]
  const options = new Set<string>()
  for (const other of assets) {
    if (!usable(other) || other.subjectId !== asset.subjectId) continue
    for (const use of other.usages) {
      if (!earlier(use, asset)) continue
      if (scene ? scene !== use.sceneId : !arrival.test(reference) || !arrival.test(use.fit + ' ' + other.variant)) continue
      const clothes = visibleClothes(use.fit).filter(item => !ownerNames(assets, item).length)
      if (clothes.length) options.add(clothes.join('、'))
    }
  }
  return options.size === 1 ? [...options][0] : undefined
}

function borrowedGarment(asset: DramaAsset, assets: readonly DramaAsset[], name: string, item: string) {
  // Prefer the target look's own description. Do not transfer the other actor's
  // appearance, unrelated clothing or a later look to the person in the photo.
  const variant = asset.variant.split(/[·、，,；;与和]/u).find(part => part.endsWith(item) && part.length < 32
    && !part.includes('的') && !uncertain.test(part) && !relative.test(part))
  const target = variant || item
  const people = assets.filter(other => usable(other) && namesFor(other).includes(name))
  const ids = new Set(people.map(other => other.subjectId))
  if (ids.size !== 1 || !people[0].subjectId || ids.has(asset.subjectId)) return target
  const matches = new Set(people.flatMap(person => person.usages
    .filter(use => earlier(use, asset) || asset.usages.some(row => row.sceneId === use.sceneId))
    .flatMap(use => visibleClothes(use.fit)).filter(part => part.endsWith(item) && !part.includes('的'))))
  const description = matches.size === 1 ? [...matches][0] : undefined
  return description?.endsWith(target) ? description : target
}

export type WardrobeContext = { prompt: string; wardrobeIssue?: string; remainder?: string }

/** Transform only generated descriptions. An unresolved instruction stays outside model text. */
export function resolveWardrobeContext(asset: DramaAsset, text: string, assets: readonly DramaAsset[]): WardrobeContext {
  if (asset.category !== 'character' || !text) return { prompt: text }
  const owners = ownerNames(assets, text)
  let wardrobeIssue: string | undefined
  const parts = text.split(literal).map((piece, index) => {
    if (index % 2) return piece
    let result = asset.dependencies.length
      ? piece.replace(/在(?:原有|原来|现有)(?:的)?(?:衣着|服装|衣服|衣装)(?:之)?外/gu, '在图1人物现有衣着外')
      : piece
    // A pronoun may be the only trace of the owner in a short script extract.
    result = result.replace(/(披上|套上|穿上|借穿)[他她]的([^，,。；;\n]{1,20})/gu, (whole, verb, noun) => {
      const match = garment.exec(noun)
      if (!match) {
        if (!apparel.test(noun)) return whole
        wardrobeIssue = ownerIssue
        return ''
      }
      const item = noun.slice(0, match.index + match[0].length)
      const label = asset.variant.endsWith(item) && !asset.variant.includes('的') ? asset.variant : item
      return verb + label + noun.slice(item.length)
    })
    for (const owner of owners) {
      const [start, ...tails] = result.split(owner + '的')
      result = start
      for (const tail of tails) {
        const clause = tail.split(/[，,。；;\n]/u)[0]
        const match = garment.exec(clause)
        if (match && match.index <= 14 && !/[“”「」]|印着|写着|名字|姓名|标识|字样/u.test(clause.slice(0, match.index))) {
          const item = clause.slice(0, match.index + match[0].length)
          const concrete = borrowedGarment(asset, assets, owner, item)
          const count = /(?:披上|披着|套上|穿上)$/u.test(result) && /衫|上衣|夹克|大衣|风衣|外套|毛衣|卫衣/u.test(concrete) ? '一件' : ''
          result += count + concrete + tail.slice(item.length)
        } else if (apparel.test(clause)) {
          wardrobeIssue = ownerIssue
          result += tail.replace(apparel, '')
        } else result += owner + '的' + tail
      }
    }
    if (!relative.test(result)) return result
    return result.replace(new RegExp(relative.source, 'gu'), (ref, offset) => {
      if (/(?:图\s*\d|参考图|底图)(?:中|上|里|人物|角色|的)*$/u.test(result.slice(0, offset))) return ref
      if (/^(?:保持|保留)/u.test(ref) && asset.dependencies.length) return '保留图1人物的衣着'
      const following = result.slice(offset + ref.length)
      if (/^[：:（(，,]\s*(?:即|也就是|具体是|是)?[^。；，,]{0,18}(?:衬衫|外套|大衣|风衣|西装|套装|礼服|裙|裤)/u.test(following)) return '换装'
      const outfit = earlierOutfit(asset, assets, ref)
      if (outfit) return '换上' + outfit
      wardrobeIssue = arrival.test(ref) ? missingArrival : missingWardrobe
      return ''
    })
  })
  let prompt = parts.join('')
  if (wardrobeIssue) {
    prompt = prompt.replace(/(?:^|[，,。；;\n])(?:披上|穿上|换上|换回|改穿)?[，,；;]+/gu, '。').replace(/^。+/u, '').trim()
  }
  return { prompt, ...(wardrobeIssue && { wardrobeIssue }) }
}

/** Guard existing prompts and edits without silently changing the text the user confirmed. */
export function wardrobePromptIssue(asset: DramaAsset, prompt: string, assets: readonly DramaAsset[], negative?: string) {
  if (unfinishedOutfit(prompt) || unfinishedOutfit(negative)) return '请填入服装款式，或添加服装参考图。'
  if (asset.category !== 'character') return
  const plain = prompt.replace(literal, '')
  if (vagueEnglish.test(plain) && !/\b(?:outfit|clothes|clothing|attire) (?:in|from|of) (?:image|photo|reference)\s*(?:#?\d|one|two)\b/iu.test(plain)) return missingWardrobe
  if (namedEnglish.test(plain)) return ownerIssue
  if (relative.test(plain) || plain.includes('的') && (garment.test(plain) || apparel.test(plain))) {
    const resolved = resolveWardrobeContext(asset, plain, assets)
    if (resolved.wardrobeIssue) return resolved.wardrobeIssue
    if (resolved.prompt !== plain && (relative.test(plain) || ownerNames(assets, plain).length || /[他她]的/u.test(plain))) {
      return relative.test(plain) ? missingWardrobe : ownerIssue
    }
  }
}

// Removing, carrying or explicitly rejecting an item is not evidence for the next outfit.
export function describesNewClothes(text: string) {
  const worn = text.replace(/(?:脱下|脱掉|脱去|换下|摘下|拿着|拎着|不穿|去掉|移除|取下)[^。，,；;\n]{0,32}?(?=穿上|换上|改穿|换成|[。，,；;\n]|$)/gu, '')
    .replace(/\b(?:take off|remove|removing|without)\b[^.,;\n]{0,64}/giu, '')
  return garment.test(worn) || /\b(?:shirt|coat|jacket|blouse|dress|suit|trousers|jeans|skirt|uniform|gown)\b/iu.test(worn)
}

/** A writing-only pass may already have filled in shoes but left the clothing unspecified. */
export function unspecifiedClothes(asset: DramaAsset, prompt = asset.prompt) {
  return asset.usages.some(use => uncertain.test(use.fit) && /衣|服|穿搭|着装|装束/u.test(use.fit)) &&
    !describesNewClothes(prompt)
}
