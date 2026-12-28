import { assetText } from './assetText'
import { useLayoutEffect, useRef, useState } from 'react'
import { dramaTurnaroundBase, isFinalDramaTurnaround, namedDramaImages } from '../../../electron/shared/drama/imageVersions'
import { PromptText } from './DramaWritingPreview'
import { dramaWritingSource, type VersionPrompt } from './generationWriting'
import { imagePromptBody } from './imagePromptBody'
import type { LibraryDocument } from './librarySession'
import type { DramaGenerationRecord } from './generation'

export type CardImageTarget = { assetId: string; mediaKey: string; name: string }

function promptVersions(name: string, record?: DramaGenerationRecord) {
  const base = isFinalDramaTurnaround(record) && dramaTurnaroundBase(record)?.mediaKey
  let candidates = 0
  return namedDramaImages(name, record).flatMap(({ image, role }) => {
    const key = image.mediaKey
    const original = record?.writingByImage?.[key]
    const text = original?.prompt?.trim() ? original : record?.editedPrompts?.[key]
    if (!text?.prompt?.trim()) return []
    const label = role === 'selected' ? base ? assetText('正式三视图') : assetText('定稿图')
      : key === base ? assetText('定稿底图') : role === 'provisional' ? assetText('暂用图') : assetText('候选图 ') + ++candidates
    const source = text === original && original ? assetText('生成时用词 · ') + dramaWritingSource(original) : assetText('此版本已保存的用词')
    return [{ image, label, source, text }]
  })
}

/** Pin the image the user clicked, even if a background batch changes the cover. */
export function CardImagePrompt({ doc, target, close, onUsePrompt }: {
  doc: LibraryDocument
  target: CardImageTarget
  close: () => void
  onUsePrompt?: (prompt: VersionPrompt) => void
}) {
  const dialog = useRef<HTMLDialogElement>(null)
  useLayoutEffect(() => {
    const element = dialog.current!
    element.showModal()
    return () => element.close()
  }, [])
  const { assetId, name } = target
  const [mediaKey, setMediaKey] = useState(target.mediaKey)
  const record = doc.generation[assetId]
  const versions = promptVersions(name, record)
  const current = versions.find(version => version.image.mediaKey === mediaKey)
  const body = current && imagePromptBody(current.text)
  const canReuse = onUsePrompt && body && !record?.turnaroundSources?.[mediaKey] &&
    record?.status !== 'running' && record?.status !== 'recoverable'
  return <dialog ref={dialog} className="drama-version-editor drama-card-prompt" aria-label={name + assetText(' · 图片提示词')}
    onCancel={event => { event.preventDefault(); event.stopPropagation(); close() }}>
    <header>
      {current && versions.length === 1 && <img src={current.image.url} alt={current.label} />}
      <div><h2 title={name}>{name}</h2>{current && <span title={current.label + ' · ' + current.source}>{current.label} · {current.source}</span>}</div>
    </header>
    <div className="drama-version-fields">
      {versions.length > 1 && <div className="drama-prompt-versions" role="group" aria-label={assetText('切换图片版本')}>
        {versions.map(({ image, label }) => <button key={image.mediaKey} type="button"
          aria-pressed={image.mediaKey === mediaKey} onClick={() => setMediaKey(image.mediaKey)}>
          <img src={image.url} alt="" loading="lazy" />{label}
        </button>)}
      </div>}
      {body ? <PromptText key={mediaKey} label={assetText('提示词')} text={body} /> : <p role="status">{assetText('此图片版本已更新，请重新查看。')}</p>}
    </div>
    <footer>
      <button type="button" onClick={close}>{assetText('关闭')}</button>
      {canReuse && <button type="button" className="primary" onClick={() => {
        close()
        onUsePrompt({ assetId, mediaKey, prompt: body })
      }}>{assetText('用此词生成')}</button>}
    </footer>
  </dialog>
}
