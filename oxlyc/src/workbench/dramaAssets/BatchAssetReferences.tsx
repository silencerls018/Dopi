import { useEffect, useId, useRef, useState, type ReactNode } from 'react'
import { IconPhotoStar, IconPhoto, IconPhotoPlus, IconUpload, IconUser } from '@tabler/icons-react'
import { directDramaImageWriting, rawDirectDramaImageWriting } from './generationReferences'
import { inspectDramaSubmission } from './generationPreviewSession'
import { DramaPreviewImage } from './DramaPreviewImage'
import { OutfitPhoto, OutfitReferenceField } from './OutfitReferenceField'
import { dramaReferenceInputs, type DramaGenerationRecord, type DramaReferenceOverride, type DramaReferenceOverrides } from './generation'
import type { LibraryDocument } from './librarySession'
import type { DramaAsset } from './model'
import { importDramaImage } from './persistence'
import './batchAssetReferences.css'

type Props = {
  projectId: string
  doc: LibraryDocument
  assetIds: readonly string[]
  overrides: DramaReferenceOverrides
  onChange: (id: string, value: DramaReferenceOverride | undefined) => void
  disabled: boolean
  onImportingChange: (busy: boolean) => void
  allowOutfitNotes: boolean
  outfitNotes: Record<string, string>
  assetPromptDrafts?: Record<string, string>
  savedPromptEditIds?: string[]
  onAssetPromptChange: (id: string, value?: string) => void
  onOutfitNoteChange: (id: string, value: string) => void
  outfitReferences: DramaReferenceOverrides
  onOutfitReferenceChange: (id: string, value?: DramaReferenceOverride) => void
}

function submittedSources(record: DramaGenerationRecord) {
  const sources = record.runSources ?? []
  return sources.filter((source, index) => sources.findIndex(item => item.mediaKey === source.mediaKey) === index)
}

function referenceViews(asset: DramaAsset, doc: LibraryDocument, overrides?: DramaReferenceOverrides) {
  const record = doc.generation[asset.id]
  const replay = !!record?.runId && (record.status === 'running' || record.status === 'recoverable')
  if (replay && record.runReferences) {
    const sources = submittedSources(record)
    return record.runReferences.flatMap((url, i) => sources[i]?.role === 'outfit' ? [] : [{
      sourceId: record.runTurnaroundSource ? asset.id : sources[i]?.sourceId,
      sourceName: record.runTurnaroundSource ? '角色三视图底图' : sources[i]?.sourceName || '任务参考图',
      url, state: '原任务已使用',
    }])
  }
  return dramaReferenceInputs(asset, doc.generation, replay ? undefined : overrides).map(input => {
    const source = input.sourceId ? doc.library.assets.find(item => item.id === input.sourceId) : undefined
    return {
      sourceId: input.sourceId,
      sourceName: input.pinned ? input.sourceName : source?.name || input.sourceName,
      url: input.image?.url,
      state: input.image ? (input.pinned ? (input.sourceId ? '本次选用 · 项目定稿' : '本次选用 · 本地图片') : '已关联底图')
        : source && !source.archived ? '待原型定稿' : '需要提供底图',
    }
  })
}

function ReferenceImages({ inputs, emptyThumb, actions, roleName = '角色原型' }: {
  inputs: ReturnType<typeof referenceViews>; emptyThumb?: ReactNode; actions?: ReactNode; roleName?: string
}) {
  return <div className="batch-reference-inputs">
    {inputs.map((input, index) => <div className="batch-reference-input" key={index}>
      {input.url ? <DramaPreviewImage src={input.url} label={input.sourceName + ' · ' + roleName} assetId={input.sourceId ?? undefined} sourceName={input.sourceName}>
        <img src={input.url} alt={(roleName === '角色原型' ? '当前原型图' : roleName) + ' · ' + input.sourceName} />
      </DramaPreviewImage> : emptyThumb || <span className="batch-reference-empty-icon"><IconPhoto size={24} stroke={1.5} aria-hidden="true" /></span>}
      <div><strong>{input.sourceName}</strong><small>{input.state}</small>{index === 0 && actions}</div>
    </div>)}
  </div>
}

function reviewedOutfit(asset: DramaAsset, doc: LibraryDocument, outfits?: DramaReferenceOverrides) {
  const record = doc.generation[asset.id]
  if (record?.runId && (record.status === 'running' || record.status === 'recoverable')) {
    const sources = submittedSources(record)
    const index = sources.findIndex(source => source.role === 'outfit')
    const url = record.runReferences?.[index]
    return url && { name: sources[index].sourceName, url }
  }
  const outfit = outfits?.[asset.id]
  return outfit && { name: outfit.sourceName, url: outfit.image.url }
}

function ReviewedOutfitPhoto({ outfit }: { outfit: { name: string; url: string } }) {
  return <div className="outfit-reference-field"><div className="batch-reference-label">服装参考图</div>
    <div className="outfit-reference-row"><OutfitPhoto name={outfit.name} url={outfit.url} /><strong>{outfit.name}</strong></div>
  </div>
}

export function BatchReferenceSummary({ doc, assetIds, overrides, outfitReferences }: Pick<Props, 'doc' | 'assetIds'> & {
  overrides?: DramaReferenceOverrides; outfitReferences?: DramaReferenceOverrides
}) {
  return <>{doc.library.assets.filter(asset => asset.category === 'character' && assetIds.includes(asset.id)).map(asset => {
    const inputs = referenceViews(asset, doc, overrides)
    const outfit = reviewedOutfit(asset, doc, outfitReferences)
    if (outfit && inputs.length) {
      const [identity, ...dependencies] = inputs
      const seen = new Set([identity.url, outfit.url])
      const extra = dependencies.filter(input => {
        if (!input.url) return true
        if (seen.has(input.url)) return false
        seen.add(input.url)
        return true
      })
      return <div className="batch-reference-summary outfit-reference-summary" key={asset.id} role="group" aria-label={asset.name + ' · 本次参考图'}>
        <div><div className="batch-reference-label">图1 · 角色原型</div><ReferenceImages inputs={[identity]} /></div>
        <div><div className="batch-reference-label">图2 · 服装参考</div>
          <div className="outfit-reference-row"><OutfitPhoto name={outfit.name} url={outfit.url} /><strong>{outfit.name}</strong></div>
        </div>
        {extra.map((input, i) => <div key={i}><div className="batch-reference-label">图{i + 3} · 关联参考</div>
          <ReferenceImages inputs={[input]} roleName="关联参考图" /></div>)}
      </div>
    }
    return inputs.length || outfit ? <div className="batch-reference-summary" key={asset.id} role="group" aria-label={asset.name + ' · 本次参考图'}>
      <div className="batch-reference-label">本次参考图</div><ReferenceImages inputs={inputs} />
      {outfit && <ReviewedOutfitPhoto outfit={outfit} />}
    </div> : null
  })}</>
}

export function BatchAssetReferences(props: Props) {
  const { doc, assetIds } = props
  const selectedIds = new Set(assetIds)
  const characters = doc.library.assets.filter(asset => selectedIds.has(asset.id) && asset.category === 'character' && !asset.archived)
  const [activeId, setActiveId] = useState('')
  const active = characters.find(asset => asset.id === activeId) ?? characters[0]
  const [importing, setImporting] = useState(false)
  if (!active) return null

  return <div className="batch-characters">
    {characters.length > 1 && <label className="batch-character-switch">
      <span>设置角色原型</span>
      <select value={active.id} disabled={props.disabled || importing} onChange={event => setActiveId(event.target.value)}>
        {characters.map(asset => <option key={asset.id} value={asset.id}>{asset.name}{props.overrides[asset.id] ? ' · 已指定原型' : ''}</option>)}
      </select>
    </label>}
    <CharacterReference key={props.projectId + '/' + active.id} {...props} asset={active} onImportingChange={busy => {
      setImporting(busy)
      props.onImportingChange(busy)
    }} />
  </div>
}

function CharacterReference({ projectId, doc, asset, overrides, onChange, disabled, onImportingChange,
  allowOutfitNotes, outfitNotes, onOutfitNoteChange, outfitReferences, onOutfitReferenceChange,
  assetPromptDrafts, onAssetPromptChange, savedPromptEditIds }: Props & { asset: DramaAsset }) {
  const [choosing, setChoosing] = useState(false)
  const [query, setQuery] = useState('')
  const [importing, setImporting] = useState(false)
  const [bindingOutfit, setBindingOutfit] = useState(false)
  const [error, setError] = useState('')
  const filePicker = useRef<HTMLInputElement>(null)
  const alive = useRef(false)
  const uploading = useRef(false)
  const onBusy = useRef(onImportingChange)
  onBusy.current = onImportingChange
  const pickerId = useId()
  const pickerButton = useRef<HTMLButtonElement>(null)
  useEffect(() => {
    alive.current = true
    return () => {
      alive.current = false
      if (uploading.current) onBusy.current(false)
    }
  }, [])
  const record = doc.generation[asset.id]
  const replay = !!record?.runId && (record.status === 'running' || record.status === 'recoverable')
  const inputs = referenceViews(asset, doc, overrides)
  const hasOverride = !!overrides[asset.id]
  const locked = disabled || replay || importing || bindingOutfit
  const outfit = reviewedOutfit(asset, doc, outfitReferences)
  const sourceMissing = inputs.some(input => !input.url)
  const candidates = doc.library.assets.flatMap(other => {
    const image = doc.generation[other.id]?.selected
    return !other.archived && image?.url && image.projectId === projectId ? [{ other, image }] : []
  }).sort((a, b) => Number(b.other.id === asset.id) - Number(a.other.id === asset.id)
    || Number(b.other.subjectId === asset.subjectId) - Number(a.other.subjectId === asset.subjectId)
    || Number(b.other.category === 'character') - Number(a.other.category === 'character'))
  const related = candidates.filter(({ other }) => other.id === asset.id || other.category === 'character' &&
    !!asset.subjectId?.trim() && other.subjectId === asset.subjectId)
  const sameCharacter = !locked && !inputs.some(input => input.url) ? related.filter(({ image }, index) =>
    related.findIndex(item => item.image.mediaKey === image.mediaKey) === index).slice(0, 3) : []
  const visible = candidates.filter(({ other, image }) => (other.name + ' ' + image.name).toLocaleLowerCase().includes(query.trim().toLocaleLowerCase()))
  const chooseCandidate = ({ other, image }: typeof candidates[number]) => {
    onChange(asset.id, { image, sourceId: other.id, sourceName: other.name })
    setChoosing(false)
    setError('')
    pickerButton.current?.focus()
  }
  const upload = async (file: File) => {
    if (locked || uploading.current) return
    uploading.current = true
    setError('')
    setImporting(true)
    onBusy.current(true)
    try {
      const image = await importDramaImage(projectId, file)
      if (alive.current) {
        onChange(asset.id, { image, sourceId: null, sourceName: file.name })
        setChoosing(false)
      }
    } catch (e) {
      if (alive.current) setError(e instanceof Error ? e.message : '导入图片失败，请重新选择。')
    } finally {
      uploading.current = false
      if (alive.current) {
        setImporting(false)
        onBusy.current(false)
      }
    }
  }
  const editingPrompt = assetPromptDrafts !== undefined && !outfitReferences[asset.id]
  const draft = assetPromptDrafts?.[asset.id]
  const note = editingPrompt
    ? draft ?? inspectDramaSubmission(() => directDramaImageWriting(asset, outfitNotes[asset.id], undefined, doc.library.assets, undefined,
        doc.imagePromptLanguage ?? 'en')).writing?.prompt ?? rawDirectDramaImageWriting(asset, outfitNotes[asset.id], undefined, doc.library.assets).prompt
    : outfitNotes[asset.id] ?? ''
  const actions = !replay && <div className="batch-reference-actions">
    <button ref={pickerButton} type="button" disabled={locked} aria-expanded={choosing} aria-controls={pickerId}
      onClick={() => { setChoosing(!choosing); setQuery(''); setError('') }}>
      <IconPhotoStar size={15} aria-hidden="true" />从项目定稿中选择
    </button>
    {inputs[0]?.url && <button type="button" disabled={locked} onClick={() => filePicker.current?.click()}>
      <IconUpload size={15} aria-hidden="true" />上传原型图
    </button>}
    {hasOverride && <button type="button" className="batch-reference-reset" disabled={locked}
      onClick={() => { onChange(asset.id, undefined); setError('') }}>{asset.dependencies.length ? '恢复关联底图' : '移除底图'}</button>}
  </div>
  return <div className="batch-reference-card" role="group" aria-label={'角色原型 · ' + asset.name}>
    <div className="batch-reference-heading"><IconUser size={16} aria-hidden="true" /><h3>{asset.name}</h3></div>
    <div className="batch-reference-body" onDragOver={event => {
      if (!event.dataTransfer.types.includes('Files')) return
      event.preventDefault()
      event.stopPropagation()
      event.dataTransfer.dropEffect = locked ? 'none' : 'copy'
    }} onDrop={event => {
      if (!event.dataTransfer.files.length) return
      event.preventDefault()
      event.stopPropagation()
      if (!locked) void upload(event.dataTransfer.files[0])
    }}>
      {!replay && <input type="file" hidden ref={filePicker} accept="image/*" disabled={locked}
        aria-label={'上传角色原型图 · ' + asset.name} onChange={event => {
          const file = event.currentTarget.files?.[0]
          event.currentTarget.value = ''
          if (file) void upload(file)
        }} />}
      <div className="batch-reference-label">角色原型图</div>
      <ReferenceImages inputs={inputs.length ? inputs : [{ sourceId: null, sourceName: replay ? '原任务未使用底图' : '尚未选择原型图',
        url: undefined, state: replay ? '' : '换装时选用同一角色的底图，保留人物长相。' }]} actions={actions}
        emptyThumb={!replay && <button className="batch-reference-add" type="button" disabled={locked} onClick={() => filePicker.current?.click()}
          title="点击选择或拖入本地图片" aria-label={'选择本地原型图 · ' + asset.name}>
          <IconPhotoPlus size={30} stroke={1.35} aria-hidden="true" /><span>{importing ? '导入中…' : '上传原型图'}</span>
        </button>} />
      {replay ? <small>继续原任务时沿用已提交的参考设置。</small> : <>
        {!choosing && sameCharacter.length > 0 && <div className="batch-reference-related" role="group" aria-label="同角色定稿">
          <small>同角色定稿</small>
          <div>{sameCharacter.map(item => <button type="button" key={item.other.id}
            data-drama-preview-src={item.image.url} data-drama-preview-label={item.other.name} data-drama-preview-asset={item.other.id}
            aria-label={'用作原型 · ' + item.other.name} title={'使用定稿图 · ' + item.other.name}
            onClick={() => chooseCandidate(item)}>
            <img src={item.image.url} alt="" loading="lazy" />
            <span>{item.other.variant || item.other.name}</span>
          </button>)}</div>
        </div>}
        {sourceMissing && <small>可直接指定本次底图，或先完成关联原型的定稿。</small>}
        {asset.dependencies.length > 1 && <small>本次选择的原型图将和已关联的参考图一起使用。</small>}
        {choosing && <div className="batch-reference-picker" id={pickerId} role="group" aria-label="选择项目定稿图">
          {candidates.length > 6 && <input type="search" value={query} aria-label="搜索项目定稿图" placeholder="搜索资产名称" onChange={e => setQuery(e.target.value)} />}
          {visible.length ? <div className="batch-reference-grid">
            {visible.map(item => <button type="button" key={item.other.id} disabled={locked}
              data-drama-preview-src={item.image.url} data-drama-preview-label={item.other.name} data-drama-preview-asset={item.other.id}
              aria-label={'使用定稿图 · ' + item.other.name} onClick={() => chooseCandidate(item)}>
              <img src={item.image.url} alt="" loading="lazy" /><span>{item.other.name}</span></button>)}
          </div> : <p>{candidates.length ? '没有匹配的定稿图。' : '项目中还没有定稿图，可从本地上传原型图。'}</p>}
        </div>}
      </>}
      {error && <p className="batch-reference-error" role="alert">{error}</p>}
      {allowOutfitNotes && !replay && <OutfitReferenceField projectId={projectId} doc={doc} characterName={asset.name}
        value={outfitReferences[asset.id]} onChange={value => onOutfitReferenceChange(asset.id, value)}
        note={note} onNoteChange={text => editingPrompt ? onAssetPromptChange(asset.id, text) : onOutfitNoteChange(asset.id, text)}
        editingPrompt={editingPrompt} showNote={!savedPromptEditIds?.includes(asset.id)}
        onRestore={editingPrompt && draft !== undefined ? () => onAssetPromptChange(asset.id) : undefined}
        hasPrototype={inputs.length > 0} disabled={locked}
        onBusyChange={busy => { setBindingOutfit(busy); onImportingChange(busy) }} />}
      {replay && outfit && <ReviewedOutfitPhoto outfit={outfit} />}
    </div>
  </div>
}
