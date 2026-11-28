import { useEffect, useRef, useState } from 'react'
import { dramaAssetImagePrompt } from '../../../electron/shared/drama/wardrobeEdit'
import { readCharacterTurnaroundPrompt } from '../generationCanvas/fixation/characterTurnaroundPromptPreference'
import type { DramaGenerationRecord } from './generation'
import { dramaWritingSource, type ImagePromptText, type VersionPrompt } from './generationWriting'
import type { LibrarySession } from './librarySession'
import type { DramaAsset } from './model'

type Props = {
  asset: DramaAsset; session: LibrarySession; record?: DramaGenerationRecord
  mediaKey: string; name: string; disabled: boolean
  onUse?: (text: VersionPrompt) => void
}

export function ImageVersionPrompt({ asset, session, record, mediaKey, name, disabled, onUse }: Props) {
  const saved = record?.editedPrompts?.[mediaKey]
  const original = record?.writingByImage?.[mediaKey]
  const sheet = !!record?.turnaroundSources?.[mediaKey]
  const current = saved ?? original ?? { prompt: sheet ? readCharacterTurnaroundPrompt() : dramaAssetImagePrompt(asset) }
  const [draft, setDraft] = useState<ImagePromptText | null>(null)
  const [error, setError] = useState('')
  const [saving, setSaving] = useState(false)
  const previous = useRef<ImagePromptText>()
  const editor = useRef<HTMLDialogElement>(null)
  const open = draft !== null
  useEffect(() => {
    const dialog = editor.current
    if (!dialog || !open) return
    dialog.showModal()
    return () => dialog.close()
  }, [open])
  const save = async () => {
    if (!draft?.prompt.trim() || saving || disabled) return
    setSaving(true)
    setError('')
    const text: ImagePromptText = { prompt: draft.prompt.trim(), ...(draft.negativePrompt?.trim() && { negativePrompt: draft.negativePrompt.trim() }) }
    try {
      await session.update(doc => {
        const live = doc?.generation[asset.id]
        if (!doc || !doc.library.assets.some(a => a.id === asset.id && !a.archived) || !live ||
          ![live.selected, live.provisional, ...live.history].some(image => image?.mediaKey === mediaKey)) throw new Error('图片版本已变化，请重新打开。')
        const latest = live.editedPrompts?.[mediaKey]
        if (latest?.prompt !== previous.current?.prompt || latest?.negativePrompt !== previous.current?.negativePrompt) {
          throw new Error('这张图的用词已有更新。请取消后重新编辑。')
        }
        return { ...doc, generation: { ...doc.generation, [asset.id]: { ...live, editedPrompts: { ...live.editedPrompts, [mediaKey]: text } } } }
      })
      setDraft(null)
    } catch (ex) { setError(ex instanceof Error ? ex.message : String(ex)) }
    finally { setSaving(false) }
  }
  return <details className="drama-choice-writing">
    <summary>提示词</summary>
    <div className="drama-version-prompt-actions">
      <button type="button" disabled={disabled} onClick={() => {
        previous.current = saved
        setError('')
        setDraft({ prompt: current.prompt, negativePrompt: current.negativePrompt })
      }}>编辑提示词</button>
      {onUse && <button type="button" disabled={disabled || !current.prompt.trim()}
        onClick={() => onUse({ assetId: asset.id, mediaKey, prompt: current.prompt, negativePrompt: current.negativePrompt })}>用此词生成</button>}
    </div>
    {(saved || original) && <>
      <small>{saved ? '此版本已保存的用词' : original && '生成时用词 · ' + dramaWritingSource(original)}</small>
      <p>{current.prompt}</p>
      {current.negativePrompt && <><small>负向提示词</small><p>{current.negativePrompt}</p></>}
    </>}
    {saved && original && <details className="drama-original-writing"><summary>查看生成时用词</summary>
      <p>{original.prompt}</p>{original.negativePrompt && <p>负向提示词<br />{original.negativePrompt}</p>}
    </details>}
    {draft && <dialog ref={editor} className="drama-version-editor" aria-label={'编辑提示词 · ' + name}
      onCancel={event => { event.preventDefault(); event.stopPropagation(); if (!saving) setDraft(null) }}>
      <form onSubmit={event => { event.preventDefault(); void save() }}>
        <header><h2>编辑提示词</h2><span>{name}</span></header>
        <div className="drama-version-fields">
          <label>正向提示词<textarea autoFocus required rows={10} value={draft.prompt} disabled={saving}
            onChange={event => setDraft({ ...draft, prompt: event.target.value })} /></label>
          <label>负向提示词（可选）<textarea rows={2} value={draft.negativePrompt ?? ''} disabled={saving}
            onChange={event => setDraft({ ...draft, negativePrompt: event.target.value })} /></label>
        </div>
        {error && <p role="alert">{error}</p>}
        <footer><button type="button" disabled={saving} onClick={() => setDraft(null)}>取消</button>
          <button type="submit" className="primary" disabled={disabled || saving || !draft.prompt.trim()}>{saving ? '保存中…' : '保存提示词'}</button></footer>
      </form>
    </dialog>}
  </details>
}
