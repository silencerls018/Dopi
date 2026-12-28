import { assetText } from './assetText'
import { useEffect, useId, useMemo, useRef, useState, type KeyboardEvent } from 'react'
import { IconHanger, IconUpload } from '@tabler/icons-react'
import { filterAssets } from '../assets/assetTypes'
import { useOutfitImages } from './useOutfitImages'
import { DramaPreviewImage } from './DramaPreviewImage'
import type { DramaReferenceOverride } from './generation'
import type { LibraryDocument } from './librarySession'
import { bindDramaImage, importDramaImage, type DramaImageRef } from './persistence'
import { outfitSlot } from '../../../electron/shared/drama/outfitSlot'
import { selectOutfitForDeletion } from './outfitChoiceText'
import type { DramaAsset } from './model'
import { OutfitChoices } from './OutfitChoices'
import { PromptRevisionBar } from './PromptRevisionBar'
import { PromptTextActions } from './PromptTextActions'
import type { OutfitAdvisor } from './outfitRecommendations'

type Props = {
  studio?: boolean
  directionHint?: string
  wardrobeIssue?: string
  projectId: string
  doc: LibraryDocument
  asset: DramaAsset
  advisor?: OutfitAdvisor
  value?: DramaReferenceOverride
  onChange: (image?: DramaReferenceOverride) => void
  note: string
  onNoteChange: (text: string) => void
  editingPrompt: boolean
  lookKind?: 'wardrobe' | 'appearance'
  showNote?: boolean
  onRestore?: () => void
  hasPrototype: boolean
  disabled: boolean
  onBusyChange: (busy: boolean) => void
}

type Picker = { mode: 'button'; query: string } | { mode: 'mention'; start: number; query: string }
type Choice = { url: string; name: string; thumbnail?: string; location: string; image?: DramaImageRef }

export function OutfitPhoto({ url, name }: { url: string; name: string }) {
  return <DramaPreviewImage src={url} label={name + assetText(' · 服装参考图')} sourceName={name}>
    <img src={url} alt={assetText('当前服装参考图 · ') + name} />
  </DramaPreviewImage>
}

export function OutfitReferenceField({ projectId, doc, asset, advisor, value, onChange, note, onNoteChange, studio, directionHint, wardrobeIssue,
  editingPrompt, lookKind, showNote = true, onRestore, hasPrototype, disabled, onBusyChange }: Props) {
  const characterName = asset.name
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
        asset.source === 'canvas' ? (asset.otherCanvas ? assetText('其他场次画布') : assetText('当前画布')) : assetText('项目素材') })
    }
    for (const asset of doc.library.assets) {
      const image = doc.generation[asset.id]?.selected
      if (!asset.archived && image?.url && image.projectId === projectId &&
        asset.name.toLocaleLowerCase().includes(query.trim().toLocaleLowerCase()) && !byUrl.has(image.url)) {
        byUrl.set(image.url, { name: asset.name, url: image.url, location: assetText('项目定稿'), image })
      }
    }
    return [...byUrl.values()]
  }, [picker, query, assets, projectId, doc])
  const active = Math.min(index, choices.length - 1)
  const fieldName = editingPrompt ? assetText('本次生图提示词') : lookKind === 'appearance' ? assetText('本次造型要求') : assetText('本次服装要求')
  const source = onRestore ? assetText('草稿自动保存') : lookKind ? assetText('来自剧本拆解 · 可编辑') : editingPrompt ? assetText('可直接编辑') : assetText('选填')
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
    } catch (e) { if (mounted.current) setError(e instanceof Error ? e.message : assetText('无法读取服装参考图，请重新选图。')) }
    finally {
      pending.current = false
      if (mounted.current) onBusy.current(false)
    }
  }
  const choose = (choice: Choice) => void bind(choice.name, async () => {
    if (choice.image) return choice.image
    if (choice.url.startsWith('blob:') || /^\/(?!\/)/u.test(choice.url)) {
      const response = await fetch(choice.url)
      if (!response.ok) throw new Error(assetText('画布中的图片已不可用，请重新选择。'))
      const blob = await response.blob()
      return importDramaImage(projectId, new File([blob], choice.name, { type: blob.type }))
    }
    return bindDramaImage(projectId, choice.url, choice.name)
  })
  const onKey = (event: KeyboardEvent<HTMLElement>) => {
    if (event.nativeEvent.isComposing || event.nativeEvent.keyCode === 229) return
    if (!picker) {
      if (notes.current && event.currentTarget === notes.current) selectOutfitForDeletion(notes.current, event.key)
      return
    }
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
  const noteVisible = showNote && (hasPrototype || !!value || !!directionHint)
  const dressing = studio && !!value
  const attachments = <div className="outfit-reference-row">
      {value && <OutfitPhoto url={value.image.url} name={value.sourceName} />}
      <div>
        {value && <strong title={value.sourceName}>{value.sourceName}</strong>}
        {!studio && <small>{value ? assetText('提取这张图中的服装款式、颜色和面料。') : assetText('可直接引用画布图片，或拖入一张服装照。')}</small>}
        <div className="batch-reference-actions">
          <button type="button" disabled={disabled} aria-expanded={!!picker} aria-controls={id} onClick={() => {
            if (picker) setPicker(undefined)
            else { setPicker({ mode: 'button', query: '' }); setIndex(0); requestAnimationFrame(() => search.current?.focus()) }
          }}>{studio ? <><IconHanger size={16} aria-hidden="true" />{value ? assetText('更换服装图') : assetText('添加服装参考图')}</> : assetText('@ 选图片')}</button>
          <button type="button" disabled={disabled} aria-label={assetText('上传服装图')} title={assetText('上传服装图')}
            onClick={() => fileInput.current?.click()}><IconUpload size={15} aria-hidden="true" />{!studio && assetText('上传服装图')}</button>
          {value && <button type="button" className="batch-reference-reset" disabled={disabled}
            onClick={() => { onChange(undefined); setError(''); setPicker(undefined) }}>{assetText('移除服装图')}</button>}
        </div>
        <input ref={fileInput} type="file" hidden accept="image/*" disabled={disabled}
          aria-label={assetText('上传服装参考图 · ') + characterName} onChange={e => { upload(e.currentTarget.files?.[0]); e.currentTarget.value = '' }} />
      </div>
    </div>
  const heading = studio ? <h3><label htmlFor={id + '-text'}>{dressing ? assetText('补充要求') : editingPrompt ? assetText('生图提示词') : assetText('造型要求')}</label> <small>{dressing ? assetText('选填') : directionHint || source}</small></h3>
    : <label htmlFor={id + '-text'}>{fieldName} <small>{source}</small></label>
  return <div className="outfit-reference-field" data-dressing={dressing || undefined} role="group" aria-label={assetText('服装参考图 · ') + characterName}
    onDragOver={e => { if (e.dataTransfer.types.includes('Files')) { e.preventDefault(); e.stopPropagation(); e.dataTransfer.dropEffect = disabled ? 'none' : 'copy' } }}
    onDrop={e => { if (e.dataTransfer.files.length) { e.preventDefault(); e.stopPropagation(); upload(e.dataTransfer.files[0]) } }}>
    {dressing ? <><h3>{assetText('服装参考')}</h3>{attachments}</> : studio ? !noteVisible && <h3>{assetText('服装参考图')} <small>{assetText('选填')}</small></h3>
      : <><div className="batch-reference-label"><IconHanger size={17} aria-hidden="true" />{assetText('服装参考图')} <small>{assetText('选填')}</small></div>{attachments}</>}
    {noteVisible && <div className="batch-reference-outfit">
      <div className="batch-reference-field-heading">
        {heading}
        {editingPrompt && <PromptTextActions label={assetText('生图提示词')} text={displayNote} field={notes}
          onChange={disabled ? undefined : onNoteChange} />}
        {onRestore && <button type="button" className="batch-reference-reset" disabled={disabled}
          onClick={() => { setPicker(undefined); onRestore(); notes.current?.focus() }}>{dressing ? assetText('重置') : assetText('恢复原文')}</button>}
      </div>
      <textarea ref={notes} id={id + '-text'} rows={editingPrompt ? 5 : lookKind ? 4 : 2} disabled={disabled} aria-label={fieldName + ' · ' + characterName}
        aria-invalid={!!wardrobeIssue || editingPrompt && !note.trim()} aria-describedby={wardrobeIssue ? id + '-wardrobe' : undefined}
        aria-controls={picker ? id : undefined} aria-activedescendant={picker?.mode === 'mention' && active >= 0 ? id + '-' + active : undefined}
        placeholder={dressing ? assetText('留空即可按图换装，也可以说“保留原来的鞋子”') : wardrobeIssue && !value ? assetText('直接输入服装或想改的地方')
          : editingPrompt ? assetText('输入本次要使用的生图提示词')
          : directionHint ? hasPrototype ? assetText('直接说想改什么，例如“把这个人物的帽子摘了”') : assetText('用一句话描述人物。要修改已有图片，请先选用底图。')
          : lookKind === 'appearance' ? assetText('描述造型或状态变化') : value ? assetText('可留空，或补充要保留的服装细节')
          : studio ? assetText('描述服装、材质或想保留的细节…') : assetText('输入 @ 选择服装图，或描述想换的衣服')}
        value={displayNote} onKeyDown={onKey}
        onFocus={event => { if (event.currentTarget.value === outfitSlot) event.currentTarget.select() }}
        onClick={event => {
          const field = event.currentTarget
          const start = field.value.indexOf(outfitSlot)
          if (start >= 0 && field.selectionStart === field.selectionEnd &&
            (field.value === outfitSlot || field.selectionStart >= start && field.selectionStart <= start + outfitSlot.length)) {
            field.setSelectionRange(start, start + outfitSlot.length)
          }
        }}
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
    {editingPrompt && noteVisible && !disabled && !!displayNote.trim() &&
      <PromptRevisionBar scopeKey={asset.id} field={notes} text={displayNote} onEdit={onNoteChange} />}
    {studio && !dressing && attachments}
    {noteVisible && !value && <OutfitChoices id={id + '-wardrobe'}
      key={JSON.stringify([projectId, asset.id, editingPrompt, advisor?.canvasId, advisor?.execution])}
      asset={asset} doc={doc} advisor={advisor} note={note} issue={wardrobeIssue} disabled={disabled}
      onChoose={text => { setPicker(undefined); onNoteChange(text) }} />}
    {noteVisible && value && wardrobeIssue && <small id={id + '-wardrobe'} role="status">{wardrobeIssue}</small>}
    {error && <p role="alert">{error}</p>}
    {value && !hasPrototype && !studio && <small>{assetText('请再选择角色原型图，以保留角色形象。')}</small>}
    {picker && <div className="batch-reference-picker outfit-image-picker">
      {picker.mode === 'button' && <input ref={search} type="search" aria-label={assetText('搜索服装参考图')} placeholder={assetText('搜索节点或项目图片')}
        value={query} disabled={disabled} onKeyDown={onKey} onChange={e => { setPicker({ mode: 'button', query: e.target.value }); setIndex(0) }} />}
      <div className="batch-reference-grid" role="listbox" aria-label={assetText('选择服装参考图')} id={id}>
        {choices.map((item, i) => <button id={id + '-' + i} key={item.url} type="button" role="option" aria-selected={i === active}
          data-drama-preview-src={item.url} data-drama-preview-label={item.name}
          aria-label={item.name} disabled={disabled} onClick={() => choose(item)} onMouseDown={e => e.preventDefault()}>
          <img src={item.thumbnail || item.url} alt="" loading="lazy" /><span>{item.name}</span><small>{item.location}</small>
        </button>)}
      </div>
      {!choices.length && <small role="status">{loading ? assetText('正在读取项目图片…') : assetText('没有匹配的图片，可上传服装图。')}</small>}
    </div>}
  </div>
}
