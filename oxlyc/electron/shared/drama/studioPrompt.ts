import type { DramaAsset } from './model'
import { builtinPortraitText } from './promptLanguage'
import { isVisualWriter, visualPrompt, type DramaVisualProfile } from './visualProfile'
import { filmParts, renderFilmText } from './filmTemplate'

export type StudioText = {
  skill: string
  state: string
  label: string
  text: string
  negative?: string
  structured: boolean
}
export type StudioBook = { choices: Record<string, string>; texts: Record<string, StudioText> }

export function studioKey(state: string, skill: string) {
  return JSON.stringify([state, skill])
}

export function chooseStudioText(book: StudioBook | undefined, state: string, skill: string, item?: StudioText): StudioBook {
  const key = studioKey(state, skill)
  return {
    choices: { ...book?.choices, [JSON.stringify(state)]: skill },
    texts: { ...book?.texts, ...(item && { [key]: item }) },
  }
}

const backgrounds = {
  gray: ['纯灰色背景', 'Solid neutral gray background'],
  white: ['纯白色背景', 'Solid white background'],
  black: ['纯黑色背景', 'Solid black background'],
}
export type StudioBackdrop = keyof typeof backgrounds
const backdrop = /\b(?:(?:solid|plain|pure|seamless|neutral|studio|flat) ){0,3}(?:gr[ae]y|white|black) (?:studio )?(?:background|backdrop)\b|(?:纯|纯色)?(?:灰|白|黑)色?背景/i
export function readBackdrop(text: string): StudioBackdrop | undefined {
  const value = text.match(backdrop)?.[0]
  return !value ? undefined : /白|white/i.test(value) ? 'white' : /黑|black/i.test(value) ? 'black' : 'gray'
}

export function setBackdrop(text: string, key: StudioBackdrop) {
  if (backdrop.test(text)) return text.replace(backdrop, match => backgrounds[key][/^[a-z]/i.test(match) ? 1 : 0])
  const original = text.trimEnd()
  const insert = original.search(/\s+--[a-z]|\n\s*(?:negative prompt|负向提示词|反向提示词)\s*[:：]/i)
  const at = insert < 0 ? original.length : insert
  const line = /\p{Script=Han}/u.test(original) ? backgrounds[key][0] + '。' : backgrounds[key][1] + '.'
  return [original.slice(0, at), line].filter(Boolean).join('\n') + original.slice(at)
}

/** Older background buttons saved a full copy. Only repair an exact copy or one reproducible
 * by that button. Never infer authorship from a sentence in a hand-edited studio draft. */
export function studioPortrait(asset: DramaAsset, item: StudioText): StudioText {
  if (!item.structured || item.skill !== '') return item
  const state = item.state && asset.statePrompts?.find(row => row.label === item.state)
  const original = state ? state.prompt : asset.sourcePrompt
  const repaired = builtinPortraitText(asset, original)
  if (original === repaired) return item
  if (item.text === original) return { ...item, text: repaired }
  const key = readBackdrop(item.text)
  return key && setBackdrop(original, key) === item.text ? { ...item, text: setBackdrop(repaired, key) } : item
}

// The older five-colour template put the grade between contrast and lighting in
// the next sentence. Match its complete wording only after a labelled palette.
const swatch = /#[a-f\d]{6}\b(?:[ \t]*\([a-z][a-z '.-]*\))?/
const colorTable = new RegExp('\\bcolor palette\\s*:\\s*' + swatch.source + '(?:\\s*,\\s*' + swatch.source + ')*\\.?')
const grading = /\s+color grading\s*:[^\r\n.!?]*\.?/
const legacyGrade = /\s+(Dramatic photochemical cinematic contrast),\s+deep obsidian-violet shadows,\s+rich black-cherry midtones,\s+restrained crimson-red accents,\s+muted ash-lavender transitions,\s+luminous antique-parchment highlights(?=[,.\s]|$)/
const paletteBlock = new RegExp(colorTable.source + '(?:' + grading.source + '|' + legacyGrade.source + ')?', 'giu')

export function withoutPalette(text: string) {
  return text.replace(paletteBlock, '$1').replace(/\n{3,}/g, '\n\n').trim()
}

export function structuredWriter(skill: string, source: string) {
  return isVisualWriter({ mode: skill ? 'external' : 'builtin', source })
}

const modelSuffix = /\s+--[a-z]|\n\s*(?:negative prompt|负向提示词|反向提示词)\s*[:：]/i
export function studioSubject(text: string) {
  const parsed = filmParts(text)
  if (parsed) return parsed.subject
  return withoutPalette(text.split(modelSuffix, 1)[0])
}

/** Never rewrite a plain/custom prompt. Provider flags already in the text stay at the end. */
export function composeStudioText(asset: DramaAsset, item: StudioText, profile?: DramaVisualProfile) {
  if (!item.structured || !item.text.trim()) return item.text
  const { text } = studioPortrait(asset, item)
  // A reference carries its own visual design. Only an explicit palette on this
  // version should override it, never the project's automatic suggestion.
  if (asset.dependencies.length) {
    const palette = asset.visualProfile?.palette
    if (!palette || asset.visualProfile?.noPalette) return text
    profile = { palette }
  }
  const assembled = renderFilmText(asset, text, profile)
  if (assembled !== undefined) return assembled
  const at = text.search(modelSuffix)
  const original = at < 0 ? text : text.slice(0, at)
  const body = profile?.palette || profile?.noPalette ? withoutPalette(original) : original
  const design = visualPrompt(profile, asset).split('\n\n').filter(line => line && !body.includes(line))
  if (!design.length && body === original) return text
  return [body, ...design].join('\n\n') + (at < 0 ? '' : text.slice(at))
}
