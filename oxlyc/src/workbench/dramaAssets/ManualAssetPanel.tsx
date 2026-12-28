import { assetText } from './assetText'
import { useLayoutEffect, useMemo, useRef, useState } from 'react'
import { IconBox, IconBuildingSkyscraper, IconChevronDown, IconFileText, IconHanger, IconUser, IconX } from '@tabler/icons-react'
import { addManualAsset, manualAssetConflict, type ManualAsset } from '../../../electron/shared/drama/sceneSupplements'
import { useProjectCanvasStore } from '../project/projectCanvasStore'
import { DramaAssetGallery } from './DramaAssetGallery'
import { manualEpisodeGroups } from './characterLooks'
import { cleanDramaErrorText, selectDramaImage } from './generation'
import { categoryNames, type LibraryDocument, type LibrarySession } from './librarySession'
import type { DramaAsset, DramaAssetCategory, DramaLibrary } from './model'
import { dramaFileError } from './persistence'
import { appendCandidates, importPictures, type Picture } from './candidateUploads'
import { CandidateOrder, ManualImageField } from './ManualPictures'
import { ManualSceneField } from './ManualSceneField'
import { resolveSceneChoice, type SceneChoice } from './manualSceneChoice'
import './manualAssetPanel.css'

const types = { character: IconUser, scene: IconBuildingSkyscraper, prop: IconBox }
const examples = { get character() { return assetText('如 林岚') }, get scene() { return assetText('如 老车站') }, get prop() { return assetText('如 黄铜钥匙') } }
const versionLabels = { get character() { return assetText('造型') }, get scene() { return assetText('版本') }, get prop() { return assetText('状态') } }
const lookTitles = { get character() { return assetText('添加造型或状态') }, get scene() { return assetText('添加场景状态') }, get prop() { return assetText('添加道具状态') } }
const lookLabels = { get character() { return assetText('造型或状态名称') }, get scene() { return assetText('场景状态名称') }, get prop() { return assetText('道具状态名称') } }
const lookExamples = { get character() { return assetText('白色礼服') }, get scene() { return assetText('夜晚、雨后') }, get prop() { return assetText('完整、破损') } }
const emptyLibrary: DramaLibrary = { version: 1, title: '全剧资产', assets: [], scenes: [] }
type Props = {
  session: LibrarySession
  doc: LibraryDocument | null
  loadError: string
  initialScene: string
  initialCategory: DramaAssetCategory
  lookOf?: DramaAsset
  initialLook?: 'outfit' | 'state'
  lookGroupName?: string
  added: (id: string, category: DramaAssetCategory, scenes: string[]) => void
  close: () => void
}

export function ManualAssetPanel({ session, doc, loadError, initialScene, initialCategory, lookOf, lookGroupName, initialLook, added, close }: Props) {
  const library = doc?.library ?? emptyLibrary
  const [category, setCategory] = useState(lookOf?.category ?? initialCategory)
  const [lookKind, setLookKind] = useState<'outfit' | 'state'>(initialLook ?? (lookOf?.category === 'character' ? 'outfit' : 'state'))
  const [input, setInput] = useState('')
  const [variant, setVariant] = useState('')
  const [prompt, setPrompt] = useState('')
  const [note, setNote] = useState('')
  const [more, setMore] = useState(false)
  const [scenes, setScenes] = useState<SceneChoice>({ ids: initialScene ? [initialScene] : [], added: [], input: '' })
  const selection = useMemo(() => resolveSceneChoice(library.scenes, scenes), [library.scenes, scenes])
  const nameField = useRef<HTMLInputElement>(null)
  const form = useRef<HTMLFormElement>(null)
  const guide = useRef(false)
  const [pictures, setPictures] = useState<Picture[]>([])
  const [progress, setProgress] = useState('')
  const [final, setFinal] = useState(true)
  const [picker, setPicker] = useState<HTMLButtonElement>()
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)
  const saving = useRef(false)
  const title = lookOf ? lookTitles[category] : assetText('手动添加资产')
  const versionLabel = lookOf ? lookLabels[category] : versionLabels[category]
  const promptLabel = lookOf ? assetText('变化描述') : assetText('生成提示词')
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
  const fieldName = lookOf ? versionLabel : assetText('资产名称')
  const disabled = busy || !validName || !hasScene || !!conflict || !!loadError || !!picker
  const help = !validName ? assetText('请填写') + fieldName : !hasScene ? assetText('请指定所属场次') :
    pictures.length > 1 ? assetText('将按顺序添加 ') + pictures.length + assetText(' 张候选图') :
    pictures.length ? (final ? assetText('确认后直接使用这张图') : assetText('这张图将保存为候选图')) : assetText('可稍后添加图片')
  const example = lookOf && category === 'character' && lookKind === 'state' ? assetText('淋雨、受伤') : lookExamples[category]
  function focusScene() {
    form.current?.querySelector<HTMLElement>('[data-scene-entry]')?.focus()
  }
  useLayoutEffect(() => {
    if (!pictures.length || !guide.current) return
    guide.current = false
    if (!validName || conflict) nameField.current?.focus()
    else if (!hasScene) focusScene()
    else form.current?.querySelector<HTMLButtonElement>('button[type=submit]')?.focus()
  }, [pictures, validName, conflict, hasScene])

  function changePictures(next: Picture[]) {
    setPictures(next)
    if (!next.length) setFinal(true)
    else if (next.length > 1) setFinal(false)
    setError('')
  }

  function choose(values: Picture[], replace = false) {
    const invalid: string[] = []
    const valid = values.filter(value => {
      const reason = 'url' in value ? '' : dramaFileError(value)
      if (reason) invalid.push('「' + value.name + '」' + reason)
      return !reason
    })
    if (valid.length) {
      guide.current = true
      changePictures(replace ? valid : [...pictures, ...valid])
      if (values.length > 1) setFinal(false)
      setPicker(undefined)
    }
    if (invalid.length) setError(assetText('已跳过 ') + invalid.length + assetText(' 个文件，') + invalid[0])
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
      // Publish the card and all chosen images in one revision, or keep the form open for correction.
      const { images, error: failed } = await importPictures(session.projectId, pictures, setProgress)
      if (failed) throw new Error(cleanDramaErrorText(failed) + assetText(' 请移除该图片或重试。'))
      await session.update(current => {
        if (current?.library !== doc?.library) throw new Error(assetText('资产库已更新，请核对后重新添加。'))
        const generation = { ...current?.generation }
        if (generation[id]) throw new Error(assetText('此资产仍有历史图片，请使用其他名称。'))
        if (images.length) generation[id] = final && pictures.length === 1 ? selectDramaImage(undefined, images[0])
          : appendCandidates({ status: 'review', history: [] }, images)
        const source = current?.skillSource
        return { ...current, version: 1, library: saved, layout: current?.layout ?? {}, generation,
          ...(source && { skillSource: { ...source, raw: { ...source.raw, dopi_asset_supplements: next.library.supplements } } }) }
      })
      added(id, category, selection.ids)
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : String(cause))
    } finally {
      saving.current = false
      setProgress('')
      setBusy(false)
    }
  }

  return <section className="drama-manual drama-sheet" aria-label={title}
    onKeyDown={event => { if (busy && event.key === 'Escape') event.preventDefault() }}>
    <form className="drama-manual-form" ref={form} onSubmit={event => { event.preventDefault(); void save() }}
      onChange={() => setError('')}>
      <header>
        <div><h2>{title}</h2>
          {lookOf && <div className="drama-manual-source"><small>{assetText(categoryNames[category])}</small><strong>{subject}</strong></div>}
        </div>
        <button type="button" aria-label={lookOf ? assetText('关闭') + title : assetText('关闭添加资产')} disabled={busy} onClick={close}><IconX size={17} /></button>
      </header>
      <div className="drama-manual-scroll"><fieldset disabled={busy} className="drama-manual-fields">
        {lookOf?.category === 'character' && <div className="drama-segments drama-manual-look-kind" role="group" aria-label={assetText('新增类型')}>
          <button type="button" aria-pressed={lookKind === 'outfit'} onClick={() => setLookKind('outfit')}><IconHanger size={17} aria-hidden="true" />{assetText('服装造型')}</button>
          <button type="button" aria-pressed={lookKind === 'state'} onClick={() => setLookKind('state')}><IconUser size={17} aria-hidden="true" />{assetText('人物状态')}</button>
        </div>}
        {!lookOf && <div className="drama-segments" role="group" aria-label={assetText('资产类型')}>
          {(Object.keys(types) as DramaAssetCategory[]).map(key => {
            const Icon = types[key]
            return <button key={key} type="button" aria-pressed={key === category} onClick={() => {
              setCategory(key)
              if (key !== category) { setVariant(''); setError('') }
            }}><Icon size={17} aria-hidden="true" />{assetText(categoryNames[key])}</button>
          })}
        </div>}
        <div className="drama-manual-main">
          <ManualImageField pictures={pictures} name={name} busy={busy} choose={choose} clear={() => changePictures([])}
            openGallery={trigger => { setError(''); setPicker(trigger) }} />
          <div className="drama-manual-name">
            <label><span>{fieldName} <small>{assetText('必填')}</small></span>
              <input ref={nameField} name={lookOf ? 'stateName' : 'assetName'} aria-label={fieldName}
                value={lookOf ? variant : input} placeholder={lookOf ? assetText('如 ') + example : examples[category]}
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
        {pictures.length > 1 && <CandidateOrder pictures={pictures} change={changePictures} />}
        <div className="manual-extra">
          <button type="button" aria-label={assetText('备注')} aria-expanded={more} onClick={() => setMore(!more)}>
            <IconFileText size={16} aria-hidden="true" />{assetText('备注')} <small>{note.trim() || prompt.trim() || !lookOf && version ? assetText('已填写') : assetText('选填')}</small>
            <IconChevronDown size={16} aria-hidden="true" />
          </button>
          {more && <div className="manual-extra-fields">
            {pictures.length === 1 && <label className="drama-check"><input type="checkbox" checked={final} onChange={e => setFinal(e.target.checked)} />{assetText('设为定稿')}<small>{assetText('取消后仅保存为候选图')}</small></label>}
            {!lookOf && <label>{versionLabel}
              <input aria-label={versionLabel} value={variant} onChange={e => setVariant(e.target.value)} placeholder={assetText('选填，如 ') + example} />
            </label>}
            <label>{assetText('创作备注')}
              <textarea aria-label={assetText('创作备注')} rows={2} value={note} onChange={e => setNote(e.target.value)} placeholder={assetText('仅供记录，不用于生成图片')} />
            </label>
            <label>{promptLabel}
              <textarea aria-label={promptLabel} rows={2} value={prompt} onChange={e => setPrompt(e.target.value)}
                placeholder={lookOf ? assetText('生成新图时，描述相对「') + lookOf.name + assetText('」的变化') : assetText('仅在生成新图时使用')} />
            </label>
          </div>}
        </div>
      </fieldset></div>
      {(loadError || conflict || error) && <p role="alert">{loadError || conflict || error}
        {loadError && <button type="button" onClick={() => void session.load()}>{assetText('重新载入')}</button>}
      </p>}
      <footer>
        <div className="manual-guidance" aria-live="polite">
          <span>{progress || (pictures.length > 0 && (!hasScene || !validName) ? assetText('图片已选好，') + help : help)}</span>
          {validName && !conflict && <small title={'@' + name}>{assetText('画布引用 @')}{name}</small>}
        </div>
        <button type="button" disabled={busy} onClick={close}>{assetText('取消')}</button>
        <button type="submit" className="primary" disabled={disabled}>{busy ? assetText('添加中…') : assetText('确认添加')}</button>
      </footer>
    </form>
    {picker && <DramaAssetGallery projectId={session.projectId} assetName={name || assetText(categoryNames[category])} trigger={picker}
      used={new Set(pictures.flatMap(picture => 'url' in picture ? [picture.url] : []))} busy={busy} error={error}
      onClose={() => { setPicker(undefined); setError('') }}
      onChoose={choose} />}
  </section>
}
