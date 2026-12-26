/** Display-only instruction in an unfinished wardrobe edit. Never include it in a provider request. */
export const outfitSlot = '「请补充服装」'
const instruction = '换上' + outfitSlot

export function showOutfitSlot(note: string) {
  if (note.includes(outfitSlot)) return note
  const head = note.match(/^(?:(?:沿用|保留)图1[^。\n]+。)?(?:(?:脱下|脱掉|脱去|换下|摘下|取下)[^。，,；;\n]+[。，,；;\n])*/u)?.[0] ?? ''
  const rest = note.slice(head.length)
  return head + instruction + (rest ? '，' + rest : '。')
}

export function withoutOutfitSlot(note: string) {
  return note.replace(/(?:换上)?「请补充服装」[，。]?/gu, '')
}

export function unfinishedOutfit(text?: string) {
  return !!text && /(?:请补充|请提供)\s*(?:服装|衣服|穿搭|衣着|造型)(?=[」”"。，,；;！!？?\s]|$)/u.test(text)
}
