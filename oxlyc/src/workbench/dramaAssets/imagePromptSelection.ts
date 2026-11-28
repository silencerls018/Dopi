import { dramaHeadingLanguage, inspectDramaPromptText, resolveDramaPromptText, type DramaPromptLanguage } from '../../../electron/shared/drama/promptLanguage'

type ImageText = { prompt: string; negativePrompt?: string; promptLanguage?: DramaPromptLanguage }
const cardNegative = /\r?\n[ \t]*(?:negative prompt|负向提示词|反向提示词|负面提示词)[：:][ \t]*/giu
const resolved = new WeakMap<ImageText, Pick<ImageText, 'prompt' | 'negativePrompt'>>()

function startsLanguageVersion(text: string) {
  const firstLine = text.trimStart().split(/\r?\n/, 1)[0]
  const label = /^(?:#{1,6}\s+|[-*]\s+)?(?:\*\*|__)?(?:([【\[][^】\]]+[】\]])|([^:：]+?)(?:[:：]|$))/.exec(firstLine)
  return !!label && dramaHeadingLanguage(label[1] ?? label[2]) !== undefined
}

export function selectDramaPromptText(text: string, language: DramaPromptLanguage, assetName?: string) {
  try { return resolveDramaPromptText(text, language) }
  catch (error) {
    if (assetName && error instanceof Error) throw new Error('「' + assetName + '」' + error.message)
    throw error
  }
}

/** An assembled prompt can contain translated direction alongside an original reference caption. */
export function resolvedDramaImageWriting<T extends ImageText>(writing: T): T {
  resolved.set(writing, { prompt: writing.prompt, negativePrompt: writing.negativePrompt })
  return writing
}

/** Asset cards may store both fields in one editor. Select versions before adding reference instructions. */
export function resolveDramaImageWriting<T extends ImageText>(writing: T, language: DramaPromptLanguage = 'en', assetName?: string): T & ImageText {
  const previous = resolved.get(writing)
  if (previous && previous.prompt === writing.prompt && previous.negativePrompt === writing.negativePrompt) return writing
  let prompt = writing.prompt
  let negative = writing.negativePrompt
  let paired = false
  let positive = inspectDramaPromptText(prompt)
  const [marker, second] = [...prompt.matchAll(cardNegative)]
  // A negative inside an explicitly labelled language belongs only to that version.
  // A negative field that opens its own labelled pair scopes both of those versions to the field.
  if (marker && !second) {
    const prefix = prompt.slice(0, marker.index)
    const suffix = prompt.slice(marker.index + marker[0].length)
    const pos = inspectDramaPromptText(prefix)
    const neg = inspectDramaPromptText(suffix)
    if ((positive.kind !== 'pair' && (pos.kind !== 'single' || neg.kind !== 'single')) ||
      (neg.kind === 'pair' && startsLanguageVersion(suffix))) {
      prompt = prefix
      positive = pos
      negative ??= suffix
    } else if (positive.kind === 'pair' && neg.kind === 'pair' && !startsLanguageVersion(prefix)) {
      throw new Error((assetName ? '「' + assetName + '」' : '') + '正向和负向的中英文版本边界不清。请分别标明中文和 English，或只保留要发送的正文。')
    }
  }
  if (positive.kind === 'pair') {
    paired = true
    prompt = positive[language]
    // Each language version can have its own bundled negative prompt.
    const [boundary] = [...prompt.matchAll(cardNegative)]
    if (boundary) {
      negative ??= prompt.slice(boundary.index + boundary[0].length).trim()
      prompt = prompt.slice(0, boundary.index).trimEnd()
        .replace(/^(?:final prompt|positive prompt|prompt|最终提示词|正向提示词|成品提示词|提示词正文|提示词)[：:][ \t]*\r?\n/iu, '')
    }
  } else if (positive.kind === 'ambiguous') prompt = selectDramaPromptText(prompt, language, assetName)
  if (negative !== undefined) negative = selectDramaPromptText(negative, language, assetName)
  if (prompt === writing.prompt && negative === writing.negativePrompt && !paired) return resolvedDramaImageWriting(writing)
  return resolvedDramaImageWriting({ ...writing, prompt, ...(negative !== undefined && { negativePrompt: negative }), ...(paired && { promptLanguage: language }) })
}
