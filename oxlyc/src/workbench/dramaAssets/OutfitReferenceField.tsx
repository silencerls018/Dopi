import { useEffect, useId, useMemo, useRef, useState, type KeyboardEvent } from 'react'
import { IconHanger, IconUpload } from '@tabler/icons-react'
import { filterAssets } from '../assets/assetTypes'
import { useOutfitImages } from './useOutfitImages'
import { DramaPreviewImage } from './DramaPreviewImage'
import type { DramaReferenceOverride } from './generation'
import type { LibraryDocument } from './librarySession'
import { bindDramaImage, importDramaImage, type DramaImageRef } from './persistence'

type Props = {
  projectId: string
  doc: LibraryDocument
  characterName: string
  value?: DramaReferenceOverride
  onChange: (image?: DramaReferenceOverride) => void
  note: string
  onNoteChange: (text: string) => void
  editingPrompt: boolean
  showNote?: boolean
  onRestore?: () => void
  hasPrototype: boolean
  disabled: boolean
  onBusyChange: (busy: boolean) => void
}

type Picker = { mode: 'button'; query: string } | { mode: 'mention'; start: number; query: string }
type Choice = { url: string; name: string; thumbnail?: string; location: string; image?: DramaImageRef }

export function OutfitPhoto({ url, name }: { url: string; name: string }) {
  return <DramaPreviewImage src={url} label={name + ' · 服装参考图'} sourceName={name}>
    <img src={url} alt={'当前服装参考图 · ' + name} />
  </DramaPreviewImage>
}

export function OutfitReferenceField({ projectId, doc, characterName, value, onChange, note, onNoteChange,
  editingPrompt, showNote = true, onRestore, hasPrototype, disabled, onBusyChange }: Props) {
  const [picker, setPicker] = useState<Picker>()
  const [index, setIndex] = useState(0)
  const [error, setError] = useState('')
  const fileInput = useRef<HTMLInputElement>(null)
  const notes = useRef<HTMLTextAreaElement>(null)
  const search = useRef<HTMLInputElement>(null)
  const id = useId()
  const mounted = useRef(false)
  const pending = useRef(false)
  const onBusy = useRef(onBusyChange)
  onBusy.current = onBusyChange
  useEffect(() => {
    mounted.current = true
    return () => { mounted.current = false; if (pending.current) onBusy.current(false) }
  }, [])

  const { assets, loading } = useOutfitImages(picker ? projectId : null)
  const query = picker?.query ?? ''
  const choices = useMemo(() => {
    if (!picker) return []
    const byUrl = new Map<string, Choice>()
    for (const asset of filterAssets(assets, { accept: ['image'], query })) {
      byUrl.set(asset.renderUrl, { url: asset.renderUrl, thumbnail: asset.thumbUrl, name: asset.name, location:
        asset.source === 'canvas' ? (asset.otherCanvas ? '其他场次画布' : '当前画布') : '项目素材' })
    }
    for (const asset of doc.library.assets) {
      const image = doc.generation[asset.id]?.selected
      if (!asset.archived && image?.url && image.projectId === projectId &&
        asset.name.toLocaleLowerCase().includes(query.trim().toLocaleLowerCase()) && !byUrl.has(image.url)) {
        byUrl.set(image.url, { name: asset.name, url: image.url, location: '项目定稿', image })
      }
    }
    return [...byUrl.values()]
  }, [picker, query, assets, projectId, doc])
  const active = Math.min(index, choices.length - 1)
  const fieldName = editingPrompt ? '本次生图提示词' : '本次服装要求'
  const displayNote = picker?.mode === 'mention'
    ? note.slice(0, picker.start) + '@' + picker.query + note.slice(picker.start) : note
  const returnFocus = () => {
    const position = picker?.mode === 'mention' ? picker.start : note.length
    requestAnimationFrame(() => {
      notes.current?.focus()
      notes.current?.setSelectionRange(position, position)
    })
  }
  const bind = async (name: string, read: () => Promise<DramaImageRef>) => {
    if (pending.current || disabled) return
    pending.current = true
    onBusy.current(true)
    setError('')
    try {
      const image = await read()
      if (mounted.current) {
        onChange({ image, sourceId: null, sourceName: name })
        setPicker(undefined)
        returnFocus()
      }
    } catch (e) { if (mounted.current) setError(e instanceof Error ? e.message : '无法读取服装参考图，请重新选图。') }
    finally {
      pending.current = false
      if (mounted.current) onBusy.current(false)
    }
  }
  const choose = (choice: Choice) => void bind(choice.name, async () => {
    if (choice.image) return choice.image
    if (choice.url.startsWith('blob:') || /^\/(?!\/)/u.test(choice.url)) {
      const response = await fetch(choice.url)
      if (!response.ok) throw new Error('画布中的图片已不可用，请重新选择。')
      const blob = await response.blob()
      return importDramaImage(projectId, new File([blob], choice.name, { type: blob.type }))
    }
    return bindDramaImage(projectId, choice.url, choice.name)
  })
  const onKey = (event: KeyboardEvent<HTMLElement>) => {
    if (!picker || event.nativeEvent.isComposing || event.nativeEvent.keyCode === 229) return
    if (event.key === 'Escape') { event.preventDefault(); event.stopPropagation(); setPicker(undefined); returnFocus() }
    if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
      event.preventDefault()
      const next = Math.max(0, Math.min(choices.length - 1, active + (event.key === 'ArrowDown' ? 1 : -1)))
      setIndex(next)
      event.currentTarget.ownerDocument.getElementById(id + '-' + next)?.scrollIntoView({ block: 'nearest' })
    }
    if (event.key === 'Enter' && choices[active]) { event.preventDefault(); choose(choices[active]) }
  }
  const upload = (file?: File) => { if (file) void bind(file.name, () => importDramaImage(projectId, file)) }
  return <div className="outfit-reference-field" role="group" aria-label={'服装参考图 · ' + characterName}
    onDragOver={e => { if (e.dataTransfer.types.includes('Files')) { e.preventDefault(); e.stopPropagation(); e.dataTransfer.dropEffect = disabled ? 'none' : 'copy' } }}
    onDrop={e => { if (e.dataTransfer.files.length) { e.preventDefault(); e.stopPropagation(); upload(e.dataTransfer.files[0]) } }}>
    <div className="batch-reference-label"><IconHanger size={17} aria-hidden="true" />服装参考图 <small>选填</small></div>
    <div className="outfit-reference-row">
      {value && <OutfitPhoto url={value.image.url} name={value.sourceName} />}
      <div>
        {value && <strong>{value.sourceName}</strong>}
        <small>{value ? '提取这张图中的服装款式、颜色和面料。' : '可直接引用画布图片，或拖入一张服装照。'}</small>
        <div className="batch-reference-actions">
          <button type="button" disabled={disabled} aria-expanded={!!picker} aria-controls={id} onClick={() => {
            if (picker) setPicker(undefined)
            else { setPicker({ mode: 'button', query: '' }); setIndex(0); requestAnimationFrame(() => search.current?.focus()) }
          }}>@ 选图片</button>
          <button type="button" disabled={disabled} onClick={() => fileInput.current?.click()}><IconUpload size={15} />上传服装图</button>
          {value && <button type="button" className="batch-reference-reset" disabled={disabled}
            onClick={() => { onChange(undefined); setError(''); setPicker(undefined) }}>移除服装图</button>}
        </div>
        <input ref={fileInput} type="file" hidden accept="image/*" disabled={disabled}
          aria-label={'上传服装参考图 · ' + characterName} onChange={e => { upload(e.currentTarget.files?.[0]); e.currentTarget.value = '' }} />
      </div>
    </div>
    {error && <p role="alert">{error}</p>}
    {value && !hasPrototype && <small>请再选择角色原型图，以保留角色形象。</small>}
    {showNote && (hasPrototype || value) && <div className="batch-reference-outfit">
      <div className="batch-reference-field-heading">
        <label htmlFor={id + '-text'}>{fieldName} <small>{editingPrompt ? '仅用于本次生成' : '选填'}</small></label>
        {onRestore && <button type="button" className="batch-reference-reset" disabled={disabled}
          onClick={() => { setPicker(undefined); onRestore(); notes.current?.focus() }}>恢复原文</button>}
      </div>
      <textarea ref={notes} id={id + '-text'} rows={editingPrompt ? 5 : 2} disabled={disabled} aria-label={fieldName + ' · ' + characterName}
        aria-invalid={editingPrompt && !note.trim()}
        aria-controls={picker ? id : undefined} aria-activedescendant={picker?.mode === 'mention' && active >= 0 ? id + '-' + active : undefined}
        placeholder={editingPrompt ? '输入本次要使用的生图提示词' : value ? '可留空，或补充要保留的服装细节' : '输入 @ 选择服装图，或描述想换的衣服'}
        value={displayNote} onKeyDown={onKey}
        onChange={e => {
          const text = e.currentTarget.value
          const end = e.currentTarget.selectionStart
          const match = /[@＠]([^@＠\s]*)$/u.exec(text.slice(0, end))
          if (match && !/[A-Za-z0-9_.-]/u.test(text[match.index - 1] || '')) {
            // Keep the query out of submitted notes. Its image binding is the durable reference.
            const remaining = text.slice(0, match.index) + text.slice(end)
            if (remaining !== note) onNoteChange(remaining)
            setPicker({ mode: 'mention', start: match.index, query: match[1] })
            setIndex(0)
          } else {
            onNoteChange(text); setPicker(undefined)
          }
        }} />
    </div>}
    {picker && <div className="batch-reference-picker outfit-image-picker">
      {picker.mode === 'button' && <input ref={search} type="search" aria-label="搜索服装参考图" placeholder="搜索节点或项目图片"
        value={query} disabled={disabled} onKeyDown={onKey} onChange={e => { setPicker({ mode: 'button', query: e.target.value }); setIndex(0) }} />}
      <div className="batch-reference-grid" role="listbox" aria-label="选择服装参考图" id={id}>
        {choices.map((item, i) => <button id={id + '-' + i} key={item.url} type="button" role="option" aria-selected={i === active}
          data-drama-preview-src={item.url} data-drama-preview-label={item.name}
          aria-label={item.name} disabled={disabled} onClick={() => choose(item)} onMouseDown={e => e.preventDefault()}>
          <img src={item.thumbnail || item.url} alt="" loading="lazy" /><span>{item.name}</span><small>{item.location}</small>
        </button>)}
      </div>
      {!choices.length && <small role="status">{loading ? '正在读取项目图片…' : '没有匹配的图片，可上传服装图。'}</small>}
    </div>}
  </div>
}
