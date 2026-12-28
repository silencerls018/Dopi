import { assetText } from './assetText'
import { useEffect, useRef, useState } from 'react'
import { dramaAssetImagePrompt } from '../../../electron/shared/drama/wardrobeEdit'
import { readCharacterTurnaroundPrompt } from '../generationCanvas/fixation/characterTurnaroundPromptPreference'
import type { DramaGenerationRecord } from './generation'
import { dramaWritingSource, type ImagePromptText, type VersionPrompt } from './generationWriting'
import type { LibrarySession } from './librarySession'
import type { DramaAsset } from './model'
import { PromptText } from './DramaWritingPreview'
import { imagePromptBody } from './imagePromptBody'
import { cleanSkillWriting } from './writingReport'
import { useProjectCanvasStore } from '../project/projectCanvasStore'
import { useCanvasAssistantPreferences } from '../generationCanvas/agent/canvasAssistantPreferences'
import { canvasExecutionChoice, type DramaExecutionSelection } from './dramaExecutionSelection'
import { PromptRevisionContext, useRevisionController } from './PromptRevisionContext'

type Props = {
  asset: DramaAsset; session: LibrarySession; record?: DramaGenerationRecord
  mediaKey: string; name: string; disabled: boolean
  onUse?: (text: VersionPrompt) => void
}

export function ImageVersionPrompt({ asset, session, record, mediaKey, name, disabled, onUse }: Props) {
  const saved = record?.editedPrompts?.[mediaKey]
  const original = record?.writingByImage?.[mediaKey]
  const sheet = !!record?.turnaroundSources?.[mediaKey]
  const current = saved ?? (original && cleanSkillWriting(original)) ?? { prompt: sheet ? readCharacterTurnaroundPrompt() : dramaAssetImagePrompt(asset) }
  const body = imagePromptBody(current)
  const originalBody = original && imagePromptBody(original)
  const [draft, setDraft] = useState<string | null>(null)
  const [error, setError] = useState('')
  const [saving, setSaving] = useState(false)
  const previous = useRef<ImagePromptText>(undefined)
  const editor = useRef<HTMLDialogElement>(null)
  const open = draft !== null
  useEffect(() => {
    const dialog = editor.current
    if (!dialog || !open) return
    dialog.showModal()
    return () => dialog.close()
  }, [open])
  const save = async () => {
    if (!draft?.trim() || saving || disabled) return
    setSaving(true)
    setError('')
    const text: ImagePromptText = { prompt: draft }
    try {
      await session.update(doc => {
        const live = doc?.generation[asset.id]
        if (!doc || !doc.library.assets.some(a => a.id === asset.id && !a.archived) || !live ||
          ![live.selected, live.provisional, ...live.history].some(image => image?.mediaKey === mediaKey)) throw new Error(assetText('图片版本已变化，请重新打开。'))
        const latest = live.editedPrompts?.[mediaKey]
        if (latest?.prompt !== previous.current?.prompt || latest?.negativePrompt !== previous.current?.negativePrompt) {
          throw new Error(assetText('这张图的用词已有更新。请取消后重新编辑。'))
        }
        return { ...doc, generation: { ...doc.generation, [asset.id]: { ...live, editedPrompts: { ...live.editedPrompts, [mediaKey]: text } } } }
      })
      setDraft(null)
    } catch (ex) { setError(ex instanceof Error ? ex.message : String(ex)) }
    finally { setSaving(false) }
  }
  return <details className="drama-choice-writing">
    <summary>{assetText('提示词')}</summary>
    <div className="drama-version-prompt-actions">
      <button type="button" disabled={disabled} onClick={() => {
        previous.current = saved
        setError('')
        setDraft(body)
      }}>{assetText('编辑提示词')}</button>
      {onUse && <button type="button" disabled={disabled || !body.trim()}
        onClick={() => onUse({ assetId: asset.id, mediaKey, prompt: body })}>{assetText('用此词生成')}</button>}
    </div>
    {(saved || original) && <>
      <small>{saved ? assetText('此版本已保存的用词') : original && assetText('生成时用词 · ') + dramaWritingSource(original)}</small>
      <p>{body}</p>
    </>}
    {originalBody && originalBody !== body && <details className="drama-original-writing"><summary>{assetText('查看生成时用词')}</summary>
      <p>{originalBody}</p>
    </details>}
    {draft !== null && <dialog ref={editor} className="drama-version-editor" aria-label={assetText('编辑提示词 · ') + name}
      onCancel={event => { event.preventDefault(); event.stopPropagation(); if (!saving) setDraft(null) }}>
      <VersionEditor projectId={session.projectId} scopeKey={JSON.stringify([asset.id, mediaKey])}
        name={name} draft={draft} setDraft={setDraft} save={save} error={error} disabled={disabled} saving={saving} />
    </dialog>}
  </details>
}

function VersionEditor({ projectId, scopeKey, name, draft, setDraft, save, error, disabled, saving }: {
  projectId: string; scopeKey: string; name: string; draft: string; setDraft: (next: string | null) => void
  save: () => Promise<void>; error: string; disabled: boolean; saving: boolean
}) {
  const canvasId = useProjectCanvasStore(state => state.activeCanvasId)
  const { preferences } = useCanvasAssistantPreferences(projectId, canvasId)
  const [writer, setExecution] = useState<DramaExecutionSelection>()
  const revision = useRevisionController({ projectId, canvasId, preferences, execution: writer ?? canvasExecutionChoice(preferences), setExecution })
  return <PromptRevisionContext.Provider value={revision.value}>
    <form onSubmit={event => { event.preventDefault(); if (!revision.blocked) void save() }}>
    <header><h2>{assetText('编辑提示词')}</h2><span>{name}</span></header>
    <div className="drama-version-fields">
      <PromptText label={assetText('提示词')} revisionKey={scopeKey} text={draft} autoFocus clearable onChange={saving ? undefined : setDraft} />
    </div>
    {error && <p role="alert">{error}</p>}
    <footer><button type="button" disabled={saving} onClick={() => setDraft(null)}>{assetText('取消')}</button>
      <button type="submit" className="primary" disabled={disabled || saving || revision.blocked || !draft.trim()}>
        {saving ? assetText('保存中…') : assetText('保存提示词')}</button></footer>
    </form>
  </PromptRevisionContext.Provider>
}
