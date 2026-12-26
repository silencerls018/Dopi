import { useRef, useState } from 'react'
import { IconLayoutGrid, IconPhoto, IconUpload, IconCheck, IconHanger, IconBox } from '@tabler/icons-react'
import { dramaReservedAssetNames, dramaTurnaroundBase, galleryImageOrder, namedDramaImages } from '../../../../electron/shared/drama/imageVersions'
import { DramaPreviewImage } from '../DramaPreviewImage'
import { DramaAssetGallery } from '../DramaAssetGallery'
import { appendCandidates, importPictures, sortedPictures, type Picture } from '../candidateUploads'
import { dramaGenerationErrorText, dramaReferenceInputs, selectDramaImage, type DramaGenerationRecord, type DramaReferenceOverride } from '../generation'
import type { LibraryDocument, LibrarySession } from '../librarySession'
import type { DramaAsset } from '../model'
import { dramaFileError, type DramaImageRef } from '../persistence'
import { imagePromptBody } from '../imagePromptBody'

type Props = {
  asset: DramaAsset; doc: LibraryDocument; session: LibrarySession; busy: boolean
  reference?: DramaReferenceOverride; setReference: (choice?: DramaReferenceOverride) => void
  onTurnaround: (id: string, source: DramaImageRef) => void
  onAdvanced: () => void
  onUsePrompt: (text: string) => void
}

export function StudioGallery({ asset, doc, session, busy, reference, setReference, onAdvanced, onTurnaround, onUsePrompt }: Props) {
  const [shown, show] = useState('')
  const [notice, setNotice] = useState('')
  const [working, setWorking] = useState(false)
  const file = useRef<HTMLInputElement>(null)
  const [picker, setPicker] = useState<{ trigger: HTMLButtonElement; bases: boolean }>()
  const [bases, setBases] = useState<DramaImageRef[]>([])
  const record = doc.generation[asset.id]
  const gallery = galleryImageOrder(namedDramaImages(asset.name, record, dramaReservedAssetNames(doc.library.assets)))
  const version = gallery.find(v => v.image.mediaKey === shown) ?? gallery[0]
  const image = version?.image
  const stored = image && (record?.editedPrompts?.[image.mediaKey] ?? record?.writingByImage?.[image.mediaKey])
  const character = asset.category === 'character'
  const base = character && dramaTurnaroundBase(record)
  const refs = dramaReferenceInputs(asset, doc.generation, reference && { [asset.id]: reference })
  const preview = refs[0]
  const blocked = busy || working || record?.status === 'recoverable'
  const openPicker = (trigger: HTMLButtonElement, bases: boolean) => {
    setNotice('')
    setPicker({ trigger, bases })
  }
  const change = (edit: (old: DramaGenerationRecord) => DramaGenerationRecord) => session.update(current => {
    if (!current || !current.library.assets.some(a => a.id === asset.id && !a.archived)) throw new Error('资产已移除。')
    const old = current.generation[asset.id] ?? { status: 'idle', history: [] }
    if (old.status === 'running' || old.status === 'recoverable') throw new Error('请先完成或找回上次任务。')
    const next = edit(old)
    return next === old ? current : { ...current, generation: { ...current.generation, [asset.id]: next } }
  })
  const run = async (task: () => Promise<void>) => {
    setWorking(true)
    setNotice('')
    try { await task() }
    catch (error) { setNotice(error instanceof Error ? error.message : String(error)) }
    finally { setWorking(false) }
  }
  const upload = (files: Picture[], forBase = false) => run(async () => {
    const valid = files.filter(picture => 'url' in picture || !dramaFileError(picture))
    const invalid = files.find((picture): picture is File => !('url' in picture) && !!dramaFileError(picture))
    const { images, error: failed } = await importPictures(session.projectId, valid, setNotice)
    const error = [invalid && '已跳过 ' + (files.length - valid.length) + ' 张，' + dramaFileError(invalid), failed].filter(Boolean).join('。')
    if (!images.length) throw new Error(error)
    if (forBase) {
      const unique = [...new Map(images.map(item => [item.mediaKey, item])).values()]
      setBases(unique)
      setReference({ sourceId: null, sourceName: unique[0].name, image: unique[0] })
      setNotice(error)
      setPicker(undefined)
      return
    }
    let count = 0
    let first = ''
    await change(old => {
      const next = appendCandidates(old, images)
      count = next.history.length - old.history.length
      if (count) first = next.history[count - 1].mediaKey
      return next
    })
    if (first) show(first)
    setPicker(undefined)
    setNotice(['已添加 ' + count + ' 张候选图', images.length > count && '重复 ' + (images.length - count) + ' 张', error].filter(Boolean).join('，'))
  })
  const confirm = () => run(async () => {
    await change(old => {
      if (![old.selected, old.provisional, ...old.history].some(item => item?.projectId === session.projectId && item.mediaKey === image.mediaKey))
        throw new Error('候选图已更新，请重新选择。')
      return selectDramaImage(old, image)
    })
    setNotice('已定稿')
  })
  const sources = <div className="drama-studio-line drama-studio-sources">
    <button disabled={blocked} onClick={() => file.current?.click()} title="可多选，按文件名排序加入候选图">
      <IconUpload size={16} />上传本地文件
    </button>
    <button disabled={blocked} onClick={event => openPicker(event.currentTarget, false)} title="从当前画布和项目素材中多选候选图">
      <IconLayoutGrid size={16} />从项目素材选择
    </button>
  </div>
  return <section className="drama-studio-gallery" aria-label="图片版本">
    {picker && <DramaAssetGallery projectId={session.projectId} assetName={asset.name} trigger={picker.trigger}
      bases={picker.bases} used={new Set(picker.bases ? [] : gallery.map(item => item.image.url))}
      busy={working} progress={working ? notice : ''} error={working ? '' : notice}
      onClose={() => { setPicker(undefined); setNotice('') }} onChoose={pictures => upload(pictures, picker.bases)} />}
    <input type="file" ref={file} hidden multiple accept="image/*" aria-label="上传候选图" onChange={event => {
      const list = sortedPictures(event.currentTarget.files ?? [])
      event.currentTarget.value = ''
      if (list.length) void upload(list)
    }} />
    <div className="drama-studio-hero" onDragOver={event => {
      event.preventDefault()
      event.stopPropagation()
      event.dataTransfer.dropEffect = blocked ? 'none' : 'copy'
    }} onDrop={event => {
      event.preventDefault()
      event.stopPropagation()
      if (!blocked && event.dataTransfer.files.length) void upload(sortedPictures(event.dataTransfer.files))
    }}>
      {image ? <>
        <DramaPreviewImage src={image.url} label={version.name} assetId={asset.id} sourceName={version.name}>
          <img src={image.url} alt={version.name} />
        </DramaPreviewImage>
        <span>{version.role === 'selected' ? '✓ 已定稿' : version.role === 'provisional' ? '暂选' : '候选图'}</span>
      </> : preview?.image ? <>
        <DramaPreviewImage src={preview.image.url} label={preview.sourceName} assetId={preview.sourceId ?? undefined} sourceName={preview.sourceName}>
          <img src={preview.image.url} alt={preview.sourceName} />
        </DramaPreviewImage>
        <span>参考底图 · {busy ? '正在处理' : '本项待生成'}</span>
      </> : <div className="drama-studio-empty">
        <IconPhoto size={40} stroke={1.25} />
        <strong>{busy || working ? '正在处理…' : '添加候选图'}</strong>
        <small>支持多选，也可拖入图片</small>
        {sources}
      </div>}
    </div>
    <div className="drama-studio-line"><strong>图片版本 {gallery.length}</strong>
      {image && version.role !== 'selected' && <button className="primary" disabled={blocked} onClick={confirm}>设为定稿</button>}
    </div>
    {gallery.length > 0 && <div className="drama-studio-thumbs">{gallery.map(row =>
      <button key={row.image.mediaKey} aria-pressed={row.image.mediaKey === image.mediaKey} onClick={() => show(row.image.mediaKey)}>
        <DramaPreviewImage src={row.image.url} label={row.name} assetId={asset.id} sourceName={row.name}>
          <img src={row.image.url} loading="lazy" alt={row.name} />
        </DramaPreviewImage>
        {row.role === 'selected' && <IconCheck size={16} />}
      </button>)}</div>}
    {(image || preview?.image) && sources}
    {!picker && notice && <small role="status">{notice}</small>}
    {record?.error && <small role="alert">{dramaGenerationErrorText(record)}</small>}
    {stored?.prompt && <details><summary>查看此图的提示词</summary><p>{imagePromptBody(stored)}</p>
      <button disabled={busy} onClick={() => onUsePrompt(imagePromptBody(stored))}>载入编辑器</button></details>}
    <div className="drama-studio-line">
      {image && <button disabled={busy} onClick={() => setReference({ image, sourceId: asset.id, sourceName: version.name, ownVersion: true })}>按此图修改</button>}
      {character && <button disabled={!base || blocked} title={base ? '核对定稿底图和三视图模板' : '请先定稿一张正脸图'}
        onClick={() => base && onTurnaround(asset.id, base)}><IconBox size={15} />三视图</button>}
      <button disabled={busy} onClick={onAdvanced}>{character && <IconHanger size={16} />}{character ? '换装与高级生成' : '高级生成'}</button>
    </div>
    {character && asset.dependencies.length <= 1 && <div className="drama-studio-line drama-studio-base-heading">
      <strong>生图底图</strong><small>仅供生成参考</small>
    </div>}
    {refs.map((ref, i) => <div className="drama-studio-base" key={i}>
      {ref.image && <DramaPreviewImage src={ref.image.url} label={ref.sourceName} assetId={ref.sourceId ?? undefined} sourceName={ref.sourceName}>
        <img src={ref.image.url} alt={ref.sourceName} />
      </DramaPreviewImage>}
      <div><small>{ref.ownVersion ? '按此图修改' : character ? '人物底图' : '参考图'} · {ref.image ? ref.pinned ? '本次指定' : '已绑定' : '待指定'}</small>
        <strong>{ref.sourceName}</strong></div>
      {ref.pinned && <button disabled={busy} onClick={() => setReference()}>取消指定</button>}
    </div>)}
    {character && asset.dependencies.length <= 1 && <div className="drama-studio-line">
      <select aria-label="选择人物底图" disabled={busy || working} value={reference?.sourceId ?? (reference ? 'base:' + reference.image.mediaKey : '')} onChange={event => {
        const photo = bases.find(item => 'base:' + item.mediaKey === event.target.value)
        if (photo) return setReference({ sourceId: null, sourceName: photo.name, image: photo })
        const source = doc.library.assets.find(a => a.id === event.target.value)
        const portrait = source && doc.generation[source.id]?.selected
        setReference(source && portrait ? { sourceId: source.id, sourceName: source.name, image: portrait } : undefined)
      }}>
        <option value="">{asset.dependencies.length ? '沿用关联底图' : '不指定底图 · 文字生图'}</option>
        {bases.length > 0 && <optgroup label="本次选入的底图">
          {bases.map((item, i) => <option key={item.mediaKey} value={'base:' + item.mediaKey}>{i + 1}. {item.name}</option>)}
        </optgroup>}
        {reference?.ownVersion && <option value={asset.id}>当前图片版本</option>}
        {doc.library.assets.filter(a => a.id !== asset.id && !a.archived && a.category === 'character' && doc.generation[a.id]?.selected)
          .map(a => <option key={a.id} value={a.id}>{a.name} · {a.variant || '定稿'}</option>)}
      </select>
      <button disabled={blocked} onClick={event => openPicker(event.currentTarget, true)}
        title="从画布、项目或本地多选，每次使用一张，不改变候选图和定稿">{bases.length ? '重选底图' : '选择底图'}</button>
    </div>}
    {bases.length > 1 && <>
      <small>已选 {bases.length} 张底图，每次使用一张，点击切换</small>
      <div className="drama-studio-thumbs drama-studio-base-options" role="group" aria-label="切换生图底图">
        {bases.map((item, i) => <button key={item.mediaKey} disabled={busy || working} aria-label={'底图 ' + (i + 1) + ' · ' + item.name}
          aria-pressed={reference?.sourceId === null && item.mediaKey === reference.image.mediaKey}
          onClick={() => setReference({ sourceId: null, sourceName: item.name, image: item })}>
          <DramaPreviewImage src={item.url} label={item.name} sourceName={item.name}>
            <img src={item.url} loading="lazy" alt={item.name} />
          </DramaPreviewImage>
        </button>)}
      </div>
    </>}
  </section>
}
