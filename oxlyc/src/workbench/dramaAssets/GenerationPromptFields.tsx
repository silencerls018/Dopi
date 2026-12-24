import type { Dispatch, SetStateAction } from 'react'
import { DramaWritingPreview, type DramaWritingPreviewItem } from './DramaWritingPreview'
import type { DramaGenerationPreviewContext, DramaSubmissionPreview } from './generationPreviewSession'
import type { DramaReferenceOverrides } from './generationReferences'

type InlinePrompt = DramaWritingPreviewItem & { sourceKey: string; submission: DramaSubmissionPreview }
type Drafts = DramaGenerationPreviewContext['directDrafts']

export function GenerationPromptFields({ editableSkillRows, inlinePrompts, portraitPrompt, sending,
  directDrafts, setDirectDrafts, changeAssetPrompt, editingAssetText, batchOutfits }: {
  editableSkillRows: (InlinePrompt & { draftKey: string })[]
  inlinePrompts: InlinePrompt[]
  portraitPrompt?: InlinePrompt
  sending: boolean
  directDrafts: Drafts
  setDirectDrafts: Dispatch<SetStateAction<Drafts>>
  changeAssetPrompt: (id: string, text?: string) => void
  editingAssetText: boolean
  batchOutfits: DramaReferenceOverrides
}) {
  return <>
    {!!editableSkillRows.length && <div className="drama-batch-inline-writing">
      <DramaWritingPreview title="本次生图提示词" items={editableSkillRows} disabled={sending} onEdit={(id, change) => {
        const row = editableSkillRows.find(item => item.id === id)!
        setDirectDrafts(old => {
          const next = { ...old }
          if (change) next[row.draftKey] = { source: row.sourceKey, text: { prompt: row.prompt, negativePrompt: row.negativePrompt, ...change } }
          else delete next[row.draftKey]
          return next
        })
      }} />
    </div>}
    {portraitPrompt?.submission.issue && <p role="alert">{portraitPrompt.submission.issue}</p>}
    {!portraitPrompt && !!inlinePrompts.length && <DramaWritingPreview title="本次生图提示词" items={inlinePrompts} disabled={sending}
      onEdit={(id, change) => {
        const item = inlinePrompts.find(row => row.id === id)!
        if (!change) {
          changeAssetPrompt(id)
          setDirectDrafts(old => { const next = { ...old }; delete next[id]; return next })
        } else if (editingAssetText && !batchOutfits[id] && change.prompt !== undefined && !directDrafts?.[id]) {
          changeAssetPrompt(id, change.prompt)
        } else {
          setDirectDrafts(old => ({ ...old, [id]: { source: item.sourceKey,
            text: { prompt: item.prompt, negativePrompt: item.negativePrompt, ...change,
              ...(change.prompt === undefined && { promptLanguage: item.submission.writing?.promptLanguage }) } } }))
        }
      }} />}
  </>
}
