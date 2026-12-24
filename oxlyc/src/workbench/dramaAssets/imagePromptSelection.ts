import { inspectDramaPromptText, resolveDramaPromptText, type DramaPromptLanguage } from '../../../electron/shared/drama/promptLanguage'
import { inspectDramaCardPrompt } from '../../../electron/shared/drama/statePromptText'

type ImageText = { prompt: string; negativePrompt?: string; promptLanguage?: DramaPromptLanguage; verbatimPromptFields?: true }
const resolved = new WeakMap<ImageText, Pick<ImageText, 'prompt' | 'negativePrompt'>>()

export function selectDramaPromptText(text: string, language: DramaPromptLanguage, assetName?: string) {
  try { return resolveDramaPromptText(text, language) }
  catch (error) {
    if (assetName && error instanceof Error) throw new Error('「' + assetName + '」' + error.message, { cause: error })
    throw error
  }
}

/** An assembled prompt can contain translated direction alongside an original reference caption. */
export function resolvedDramaImageWriting<T extends ImageText>(writing: T): T {
  resolved.set(writing, { prompt: writing.prompt, negativePrompt: writing.negativePrompt })
  return writing
}

/** Preserve complete versions. Only old cards with separately localized sections need field selection. */
export function inspectImagePrompt(text: string) {
  const card = inspectDramaCardPrompt(text)
  if (card.negativePrompt !== undefined && card.versions.kind === 'single' && inspectDramaPromptText(card.negativePrompt).kind === 'single') {
    return { ...card, prompt: text, versions: { kind: 'single' as const, text }, negativePrompt: undefined }
  }
  return card
}

/** Asset cards may store both fields in one editor. Select versions before adding reference instructions. */
export function resolveDramaImageWriting<T extends ImageText>(writing: T, language: DramaPromptLanguage = 'en', assetName?: string): T & ImageText {
  if (writing.verbatimPromptFields === true) return writing
  const previous = resolved.get(writing)
  if (previous && previous.prompt === writing.prompt && previous.negativePrompt === writing.negativePrompt) return writing
  const card = inspectImagePrompt(writing.prompt)
  if (card.issue) throw new Error((assetName ? '「' + assetName + '」' : '') + card.issue)
  let prompt = card.prompt
  let negative = writing.negativePrompt ?? card.negativePrompt
  let paired = false
  const positive = card.versions
  if (positive.kind === 'pair') {
    paired = true
    prompt = positive[language]
  } else if (positive.kind === 'ambiguous') prompt = selectDramaPromptText(prompt, language, assetName)
  if (negative !== undefined) negative = selectDramaPromptText(negative, language, assetName)
  if (prompt === writing.prompt && negative === writing.negativePrompt && !paired) return resolvedDramaImageWriting(writing)
  return resolvedDramaImageWriting({ ...writing, prompt, ...(negative !== undefined && { negativePrompt: negative }), ...(paired && { promptLanguage: language }) })
}
