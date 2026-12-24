import { imagePromptBody } from '../../../electron/shared/drama/imagePromptBody'
import type { DramaImageWriting } from './generationWriting'

export { imagePromptBody }

/** Call after language selection. From this point preview, receipt and image request share one text. */
export function singleBodyWriting(writing: DramaImageWriting): DramaImageWriting {
  if (writing.negativePrompt === undefined) return writing
  const { negativePrompt, ...rest } = writing
  return { ...rest, prompt: imagePromptBody({ prompt: writing.prompt, negativePrompt }), verbatimPromptFields: true }
}
