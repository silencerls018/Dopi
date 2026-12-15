import { resolveDramaPromptText, type DramaPromptLanguage } from '../../../electron/shared/drama/promptLanguage'
import { dramaCardNegative, inspectDramaCardPrompt } from '../../../electron/shared/drama/statePromptText'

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

/** A language version may have its own positive and negative fields. */
export function dramaVersionPromptFields(prompt: string) {
  const [boundary] = [...prompt.matchAll(dramaCardNegative)]
  if (!boundary) return { prompt }
  return {
    prompt: prompt.slice(0, boundary.index).trimEnd()
      .replace(/^(?:final prompt|positive prompt|prompt|最终提示词|正向提示词|成品提示词|提示词正文|提示词)[：:][ \t]*\r?\n/iu, ''),
    negativePrompt: prompt.slice(boundary.index + boundary[0].length).trim(),
  }
}

/** Asset cards may store both fields in one editor. Select versions before adding reference instructions. */
export function resolveDramaImageWriting<T extends ImageText>(writing: T, language: DramaPromptLanguage = 'en', assetName?: string): T & ImageText {
  if (writing.verbatimPromptFields === true) return writing
  const previous = resolved.get(writing)
  if (previous && previous.prompt === writing.prompt && previous.negativePrompt === writing.negativePrompt) return writing
  const card = inspectDramaCardPrompt(writing.prompt)
  if (card.issue) throw new Error((assetName ? '「' + assetName + '」' : '') + card.issue)
  let prompt = card.prompt
  let negative = writing.negativePrompt ?? card.negativePrompt
  let paired = false
  const positive = card.versions
  if (positive.kind === 'pair') {
    paired = true
    const fields = dramaVersionPromptFields(positive[language])
    prompt = fields.prompt
    negative ??= fields.negativePrompt
  } else if (positive.kind === 'ambiguous') prompt = selectDramaPromptText(prompt, language, assetName)
  if (negative !== undefined) negative = selectDramaPromptText(negative, language, assetName)
  if (prompt === writing.prompt && negative === writing.negativePrompt && !paired) return resolvedDramaImageWriting(writing)
  return resolvedDramaImageWriting({ ...writing, prompt, ...(negative !== undefined && { negativePrompt: negative }), ...(paired && { promptLanguage: language }) })
}
