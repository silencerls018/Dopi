import { withoutWritingReport } from '../../../electron/shared/drama/writingReport'
import type { DramaImageWriting } from './generationWriting'

/** Filter only the working copy. Literal edits, original receipts and user overrides stay intact. */
export function cleanSkillWriting(writing: DramaImageWriting): DramaImageWriting {
  if (writing.profile.mode === 'asset' || writing.editedFrom || writing.verbatimPromptFields) return writing
  const prompt = withoutWritingReport(writing.prompt)
  const negativePrompt = writing.skillNegativePrompt === undefined && writing.negativePrompt
    ? withoutWritingReport(writing.negativePrompt) || undefined : writing.negativePrompt
  if (prompt === writing.prompt && negativePrompt === writing.negativePrompt) return writing
  return { ...writing, prompt, negativePrompt }
}
