export type ManualScene = { id: string; name: string }

const clean = (value: string) => value.trim().replace(/\s+/gu, ' ')
const key = (value: string) => clean(value.normalize('NFKC')).toLowerCase()
const reserved = new Set([...Object.getOwnPropertyNames(Object.prototype), 'prototype'].map(key))

function checked(value: string) {
  if (typeof value !== 'string' || !value.trim()) throw Error('请填写场次编号或名称。')
  // The ID also becomes a lookup key in canvas assignments and exported project documents.
  if (/[\p{Cc}\p{Cs}\u200b\u200e\u200f\u202a-\u202e\u2066-\u2069\ufeff]/u.test(value))
    throw Error('场次中含有换行或不可见字符，请重新填写。')
  const label = clean(value)
  if (reserved.has(key(label))) throw Error('该名称是系统保留字，请换一个场次编号或名称。')
  if (!/[\p{L}\p{N}]/u.test(label)) throw Error('请填写有效的场次编号或名称。')
  return label
}

function ordinal(text: string): string {
  const digits = '零一二三四五六七八九'
  const value = text.replace(/两/g, '二').replace(/〇/g, '零')
  if (/^\d/u.test(value)) return value.replace(/^0+(?=\d)/u, '').toUpperCase()
  if (!/[十百千]/u.test(value)) return [...value].map(char => digits.indexOf(char)).join('').replace(/^0+(?=\d)/u, '')
  let result = 0, digit = 0
  for (const char of value) {
    const unit = ({ 十: 10, 百: 100, 千: 1000 } as Record<string, number>)[char]
    if (unit) { result += (digit || 1) * unit; digit = 0 }
    else digit = digits.indexOf(char)
  }
  return String(result + digit)
}

// Require a complete slate. A title such as “24小时便利店” is not a reference to scene 24.
function slate(value: string) {
  const original = clean(value)
  const input = original.replace(/[０-９－：，]/gu, char => char.normalize('NFKC')).replace(/[–—]/gu, '-')
  const match = /^(?:第 ?(\d+|[零〇一二两三四五六七八九十百千]+) ?集 ?[·:,-]? ?)?第? ?(\d+[A-Z]?|[零〇一二两三四五六七八九十百千]+) ?场(?=$|[ ·:,])/iu.exec(input)
    ?? /^(?:(?:SC(?:ENE)?\.?|场次) ?:? ?)?(?:(\d+) ?- ?)?(\d+[A-Z]?)(?=$|[ ·:])/iu.exec(input)
  if (!match) return
  const id = (match[1] ? ordinal(match[1]) + '-' : '') + ordinal(match[2])
  const name = original.slice(match[0].length).replace(/^ ?[·:：,，]? ?/u, '')
  return { id, name }
}

const canonical = (id: string) => slate(id)?.id ?? key(id)

/** Only a unique title may stand in for a numbered scene. Never infer the episode from a bare number. */
function matches(scene: ManualScene, scenes: readonly ManualScene[]) {
  const id = canonical(scene.id)
  const titleOnly = scene.name === scene.id && !slate(scene.id)
  return scenes.filter(row => canonical(row.id) === id || titleOnly && key(row.name) === id)
}

export function resolveManualScene(text: string, scenes: readonly ManualScene[]): { scene: ManualScene; existing: boolean } {
  const input = checked(text)
  if (/^\d+(-\d+)?[A-Z]?\s*[,、;/]\s*\d+/iu.test(key(input)))
    throw Error('请逐个添加场次，或在列表中多选。')
  if (/^(?:第 ?[\d零〇一二两三四五六七八九十百千]+ ?集|\d+ ?[-–—])$/u.test(key(input)))
    throw Error('请填写完整场次编号，如 2-3。')
  const parsed = slate(input)
  const id = parsed?.id ?? input
  const scene = { id, name: parsed?.name ? checked(parsed.name) : id }
  const found = matches(scene, scenes)
  if (found.length > 1) throw Error('有多个场次同名或编号相似，请在列表选择具体场次。')
  if (found.length) {
    const match = found[0]
    if (parsed?.name && key(match.name) !== key(scene.name))
      throw Error('场次 ' + match.id + ' 已登记为「' + match.name + '」，请核对编号或直接从列表选择。')
    return { scene: match, existing: true }
  }
  if (parsed && !id.includes('-') && scenes.some(row => slate(row.id)?.id.endsWith('-' + id)))
    throw Error('该场次已有分集编号，请填写完整编号（如 2-3）或从列表选择。')
  return { scene, existing: false }
}

/** A new script may supply the real scene title or assign an ID to a previously unnumbered scene. */
export function matchStoredManualScene(scene: ManualScene, scenes: readonly ManualScene[]) {
  const { id, name } = scene
  if (checked(id) !== id || checked(name) !== name) throw Error('工作稿中的手填场次无效。')
  const exact = scenes.find(row => row.id === id)
  if (exact) return exact
  const found = matches(scene, scenes)
  if (found.length === 1) return found[0]
}
