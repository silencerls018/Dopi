import { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react'
import { IconBox, IconBuildingSkyscraper, IconChevronDown, IconFileText, IconHanger, IconPhoto, IconPhotoPlus, IconUser, IconX } from '@tabler/icons-react'
import { addManualAsset, manualAssetConflict, type ManualAsset } from '../../../electron/shared/drama/sceneSupplements'
import { useProjectCanvasStore } from '../project/projectCanvasStore'
import { DramaAssetGallery } from './DramaAssetGallery'
import { manualEpisodeGroups } from './characterLooks'
import { selectDramaImage } from './generation'
import { categoryNames, type LibraryDocument, type LibrarySession } from './librarySession'
import type { DramaAsset, DramaAssetCategory, DramaLibrary } from './model'
import { bindDramaImage, importDramaImage } from './persistence'
import { ManualSceneField } from './ManualSceneField'
import { resolveSceneChoice, type SceneChoice } from './manualSceneChoice'
import './manualAssetPanel.css'

const types = { character: IconUser, scene: IconBuildingSkyscraper, prop: IconBox }
const examples = { character: '如 林岚', scene: '如 老车站', prop: '如 黄铜钥匙' }
const versionLabels = { character: '造型', scene: '版本', prop: '状态' }
const lookTitles = { character: '添加造型或状态', scene: '添加场景状态', prop: '添加道具状态' }
const lookLabels = { character: '造型或状态名称', scene: '场景状态名称', prop: '道具状态名称' }
const lookExamples = { character: '白色礼服', scene: '夜晚、雨后', prop: '完整、破损' }
const emptyLibrary: DramaLibrary = { version: 1, title: '全剧资产', assets: [], scenes: [] }
type Picture = File | { name: string; url: string }
type Props = {
  session: LibrarySession
  doc: LibraryDocument | null
  loadError: string
  initialScene: string
  initialCategory: DramaAssetCategory
  lookOf?: DramaAsset
  lookGroupName?: string
  added: (id: string, category: DramaAssetCategory, scenes: string[]) => void
  close: () => void
}

function PicturePreview({ picture, name }: { picture: Picture; name: string }) {
  const [url, setUrl] = useState('')
  useEffect(() => {
    if ('url' in picture) { setUrl(picture.url); return }
    const local = URL.createObjectURL(picture)
    setUrl(local)
    return () => URL.revokeObjectURL(local)
  }, [picture])
  return url && <img src={url} alt="" data-drama-preview-src={url} data-drama-preview-label={name || '资产图片'} />
}

export function ManualAssetPanel({ session, doc, loadError, initialScene, initialCategory, lookOf, lookGroupName, added, close }: Props) {
  const library = doc?.library ?? emptyLibrary
  const [category, setCategory] = useState(lookOf?.category ?? initialCategory)
  const [lookKind, setLookKind] = useState<'outfit' | 'state'>(lookOf?.category === 'character' ? 'outfit' : 'state')
  const [input, setInput] = useState('')
  const [variant, setVariant] = useState('')
  const [prompt, setPrompt] = useState('')
  const [note, setNote] = useState('')
  const [more, setMore] = useState(false)
  const [scenes, setScenes] = useState<SceneChoice>({ ids: initialScene ? [initialScene] : [], added: [], input: '' })
  const selection = useMemo(() => resolveSceneChoice(library.scenes, scenes), [library.scenes, scenes])
  const nameField = useRef<HTMLInputElement>(null)
  const upload = useRef<HTMLInputElement>(null)
  const form = useRef<HTMLFormElement>(null)
  const guide = useRef(false)
  const [picture, setPicture] = useState<Picture>()
  const [final, setFinal] = useState(true)
  const [picker, setPicker] = useState<HTMLButtonElement>()
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)
  const saving = useRef(false)
  const title = lookOf ? lookTitles[category] : '手动添加资产'
  const versionLabel = lookOf ? lookLabels[category] : versionLabels[category]
  const promptLabel = lookOf ? '变化描述' : '生成提示词'
  const subject = (lookOf ? lookGroupName || lookOf.subject || lookOf.name : input).trim().replace(/^[@＠]\s*/u, '').replace(/\s+/gu, ' ')
  const version = variant.trim().replace(/\s+/gu, ' ')
  const name = version ? subject + '（' + version + '）' : subject
  const validName = !!subject && (!lookOf || !!version)
  const item = useMemo((): ManualAsset => ({ category, name, ...(version && { variant: version }),
    ...(lookOf ? { lookOfId: lookOf.id, lookKind } : version && category !== 'character' ? { lookKind: 'state' } : {}) }),
  [category, name, version, lookOf, lookKind])
  const conflict = useMemo(() => validName && manualAssetConflict(library, item), [library, validName, item])
  const canvases = useProjectCanvasStore(state => state.projectId === session.projectId ? state.canvases : undefined)
  const episodes = useMemo(() => doc ? manualEpisodeGroups(doc, canvases) : [], [doc, canvases])
  const hasScene = !selection.error && !!selection.ids.length
  const fieldName = lookOf ? versionLabel : '资产名称'
  const disabled = busy || !validName || !hasScene || !!conflict || !!loadError || !!picker
  const help = !validName ? '请填写' + fieldName : !hasScene ? '请指定所属场次' :
    picture ? (final ? '确认后直接使用这张图' : '这张图将保存为候选图') : '可稍后添加图片'
  const example = lookOf && category === 'character' && lookKind === 'state' ? '淋雨、受伤' : lookExamples[category]
  function focusScene() {
    form.current?.querySelector<HTMLElement>('[data-scene-entry]')?.focus()
  }
  useLayoutEffect(() => {
    if (!picture || !guide.current) return
    guide.current = false
    if (!validName || conflict) nameField.current?.focus()
    else if (!hasScene) focusScene()
    else form.current?.querySelector<HTMLButtonElement>('button[type=submit]')?.focus()
  }, [picture, validName, conflict, hasScene])

  function choose(value: Picture) {
    if (!('url' in value) && (value.size > 64 * 1024 * 1024 || !value.size || value.type && !value.type.startsWith('image/'))) {
      setError('请选择不超过 64 MB 的有效图片。')
      return
    }
    setError('')
    guide.current = true
    setPicture(value)
    setPicker(undefined)
  }

  async function save() {
    if (disabled || saving.current) return
    saving.current = true
    setBusy(true)
    setError('')
    try {
      const next = addManualAsset(library, item, selection.ids, prompt, selection.added)
      const id = next.assetId
      const saved = note.trim() ? { ...next.library, assets: next.library.assets.map(asset =>
        asset.id === id ? { ...asset, productionNote: note.trim() } : asset) } : next.library
      // Keep the file local to the form until confirmation. Publish card and image in one revision.
      const image = picture && ('url' in picture
        ? await bindDramaImage(session.projectId, picture.url, picture.name)
        : await importDramaImage(session.projectId, picture))
      if (image && image.projectId !== session.projectId) throw new Error('图片不属于当前项目，请重新选择。')
      await session.update(current => {
        if (current?.library !== doc?.library) throw new Error('资产库已更新，请核对后重新添加。')
        const generation = { ...current?.generation }
        if (generation[id]) throw new Error('此资产仍有历史图片，请使用其他名称。')
        if (image) generation[id] = final ? selectDramaImage(undefined, image) : { status: 'review', history: [image] }
        const source = current?.skillSource
        return { ...current, version: 1, library: saved, layout: current?.layout ?? {}, generation,
          ...(source && { skillSource: { ...source, raw: { ...source.raw, dopi_asset_supplements: next.library.supplements } } }) }
      })
      added(id, category, selection.ids)
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : String(cause))
    } finally {
      saving.current = false
      setBusy(false)
    }
  }

  return <section className="drama-manual drama-sheet" aria-label={title}
    onKeyDown={event => { if (busy && event.key === 'Escape') event.preventDefault() }}>
    <form className="drama-manual-form" ref={form} onSubmit={event => { event.preventDefault(); void save() }}
      onChange={() => setError('')}>
      <header>
        <div><h2>{title}</h2>
          {lookOf && <div className="drama-manual-source"><small>{categoryNames[category]}</small><strong>{subject}</strong></div>}
        </div>
        <button type="button" aria-label={lookOf ? '关闭' + title : '关闭添加资产'} disabled={busy} onClick={close}><IconX size={17} /></button>
      </header>
      <div className="drama-manual-scroll"><fieldset disabled={busy} className="drama-manual-fields">
        {lookOf?.category === 'character' && <div className="drama-segments drama-manual-look-kind" role="group" aria-label="新增类型">
          <button type="button" aria-pressed={lookKind === 'outfit'} onClick={() => setLookKind('outfit')}><IconHanger size={17} aria-hidden="true" />服装造型</button>
          <button type="button" aria-pressed={lookKind === 'state'} onClick={() => setLookKind('state')}><IconUser size={17} aria-hidden="true" />人物状态</button>
        </div>}
        {!lookOf && <div className="drama-segments" role="group" aria-label="资产类型">
          {(Object.keys(types) as DramaAssetCategory[]).map(key => {
            const Icon = types[key]
            return <button key={key} type="button" aria-pressed={key === category} onClick={() => {
              setCategory(key)
              if (key !== category) { setVariant(''); setError('') }
            }}><Icon size={17} aria-hidden="true" />{categoryNames[key]}</button>
          })}
        </div>}
        <div className="drama-manual-main">
          <div className="manual-image-column">
            <div className="drama-manual-art">
              <button type="button" data-upload-image aria-label={picture ? '更换图片' : '上传图片'} onClick={() => upload.current?.click()}
                onDragOver={e => { e.preventDefault(); e.stopPropagation() }}
                onDrop={e => {
                  e.preventDefault(); e.stopPropagation()
                  if (e.dataTransfer.files.length === 1 && !busy) choose(e.dataTransfer.files[0])
                  else setError('请一次拖入一张图片。')
                }}>
                {picture ? <><PicturePreview picture={picture} name={name} /><span>更换图片</span></>
                  : <><IconPhotoPlus size={28} stroke={1.5} aria-hidden="true" />上传图片<small>或拖入本地图片</small></>}
              </button>
              {picture && <button type="button" aria-label="移除图片" title="移除图片" onClick={() => { setPicture(undefined); setError('') }}><IconX size={14} /></button>}
              <input type="file" hidden ref={upload} aria-label="直接上传图片" accept="image/*" onChange={e => {
                const file = e.target.files?.[0]
                e.target.value = ''
                if (file) choose(file)
              }} />
            </div>
            <button className="manual-image-library" type="button" aria-label="选择图片" onClick={e => { setError(''); setPicker(e.currentTarget) }}>
              <IconPhoto size={16} aria-hidden="true" />从素材中选择
            </button>
          </div>
          <div className="drama-manual-name">
            <label><span>{fieldName} <small>必填</small></span>
              <input ref={nameField} name={lookOf ? 'stateName' : 'assetName'} aria-label={fieldName}
                value={lookOf ? variant : input} placeholder={lookOf ? '如 ' + example : examples[category]}
                onKeyDown={event => {
                  if (event.key !== 'Enter' || event.nativeEvent.isComposing || hasScene) return
                  event.preventDefault()
                  if (validName && !conflict) focusScene()
                }}
                onChange={e => lookOf ? setVariant(e.target.value) : setInput(e.target.value)} required />
            </label>
            <ManualSceneField scenes={library.scenes} episodes={episodes} value={scenes} selection={selection} onChange={setScenes} />
          </div>
        </div>
        <div className="manual-extra">
          <button type="button" aria-label="备注" aria-expanded={more} onClick={() => setMore(!more)}>
            <IconFileText size={16} aria-hidden="true" />备注 <small>{note.trim() || prompt.trim() || !lookOf && version ? '已填写' : '选填'}</small>
            <IconChevronDown size={16} aria-hidden="true" />
          </button>
          {more && <div className="manual-extra-fields">
            {picture && <label className="drama-check"><input type="checkbox" checked={final} onChange={e => setFinal(e.target.checked)} />设为定稿<small>取消后仅保存为候选图</small></label>}
            {!lookOf && <label>{versionLabel}
              <input aria-label={versionLabel} value={variant} onChange={e => setVariant(e.target.value)} placeholder={'选填，如 ' + example} />
            </label>}
            <label>创作备注
              <textarea aria-label="创作备注" rows={2} value={note} onChange={e => setNote(e.target.value)} placeholder="仅供记录，不用于生成图片" />
            </label>
            <label>{promptLabel}
              <textarea aria-label={promptLabel} rows={2} value={prompt} onChange={e => setPrompt(e.target.value)}
                placeholder={lookOf ? '生成新图时，描述相对「' + lookOf.name + '」的变化' : '仅在生成新图时使用'} />
            </label>
          </div>}
        </div>
      </fieldset></div>
      {(loadError || conflict || error) && <p role="alert">{loadError || conflict || error}
        {loadError && <button type="button" onClick={() => void session.load()}>重新载入</button>}
      </p>}
      <footer>
        <div className="manual-guidance" aria-live="polite">
          <span>{picture && (!hasScene || !validName) ? '图片已选好，' + help : help}</span>
          {validName && !conflict && <small title={'@' + name}>画布引用 @{name}</small>}
        </div>
        <button type="button" disabled={busy} onClick={close}>取消</button>
        <button type="submit" className="primary" disabled={disabled}>{busy ? '添加中…' : '确认添加'}</button>
      </footer>
    </form>
    {picker && <DramaAssetGallery projectId={session.projectId} assetName={name || categoryNames[category]} trigger={picker}
      used={new Set()} busy={busy} error={error} onClose={() => { setPicker(undefined); setError('') }}
      onPick={asset => choose({ url: asset.renderUrl, name: asset.name })} onUpload={choose} />}
  </section>
}
