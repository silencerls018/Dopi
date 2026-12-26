import type { DramaAsset, DramaStatePrompt } from './model'
import { builtinPortraitText, dramaHeadingLanguage, inspectDramaPromptText } from './promptLanguage'

export const dramaCardNegative = /\r?\n[ \t]*(?:negative prompt|负向提示词|反向提示词|负面提示词)[：:][ \t]*/giu

function startsLanguageVersion(text: string) {
  const firstLine = text.trimStart().split(/\r?\n/, 1)[0]
  const label = /^(?:#{1,6}\s+|[-*]\s+)?(?:\*\*|__)?(?:([【[][^】\]]+[】\]])|([^:：]+?)(?:[:：]|$))/.exec(firstLine)
  return !!label && dramaHeadingLanguage(label[1] ?? label[2]) !== undefined
}

export function inspectDramaCardPrompt(text: string) {
  const versions = inspectDramaPromptText(text)
  const [marker, second] = [...text.matchAll(dramaCardNegative)]
  if (marker && !second) {
    const prefix = text.slice(0, marker.index).trimEnd()
    const suffix = text.slice(marker.index + marker[0].length).trim()
    const positive = inspectDramaPromptText(prefix)
    const negative = inspectDramaPromptText(suffix)
    // A negative inside an explicitly labelled language belongs only to that version.
    if (versions.kind === 'single' || (versions.kind !== 'pair' && (positive.kind !== 'single' || negative.kind !== 'single')) ||
      (negative.kind === 'pair' && startsLanguageVersion(suffix))) {
      return { prompt: prefix, versions: positive, negativePrompt: suffix, hasNegative: true }
    } else if (versions.kind === 'pair' && negative.kind === 'pair' && !startsLanguageVersion(prefix)) {
      return { prompt: text, versions, hasNegative: true,
        issue: '正向和负向的中英文版本边界不清。请分别标明中文和 English，或只保留要发送的正文。' }
    }
  }
  return { prompt: text, versions, hasNegative: !!marker }
}

export function getDramaStatePromptText(asset: DramaAsset, state: DramaStatePrompt, isDefault: boolean): DramaStatePrompt {
  if (!isDefault || asset.prompt === asset.sourcePrompt) {
    const prompt = builtinPortraitText(asset, state.prompt)
    return prompt === state.prompt ? state : { ...state, prompt }
  }
  // A manual replacement owns the complete default prompt, including removal of exclusions.
  return { label: state.label, prompt: asset.prompt, editPrompt: state.editPrompt }
}
