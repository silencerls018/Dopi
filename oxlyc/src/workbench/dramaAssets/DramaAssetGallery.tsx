import { assetText } from './assetText'
import React from 'react'
import { createPortal } from 'react-dom'
import { IconArrowLeft, IconCheck, IconPhoto, IconSearch, IconUpload, IconZoomIn } from '@tabler/icons-react'
import { AssetBrowserThumb } from '../assets/AssetBrowserThumb'
import { filterAndSortBrowserAssets } from '../assets/assetBrowserModel'
import { filterAssets, type AssetRef, type AssetSource } from '../assets/assetTypes'
import { useAssetBrowserPool } from '../assets/useAssetBrowserPool'
import { useProjectCanvasStore } from '../project/projectCanvasStore'
import { sortedPictures, type Picture } from './candidateUploads'
import './dramaAssetPicker.css'

const sources = { get all() { return assetText('全部') }, get canvas() { return assetText('当前画布') }, get project() { return assetText('项目素材') } } as const
type Source = AssetSource | 'all'
const sourceOf = (asset: AssetRef) => asset.otherCanvas ? 'project' : asset.source
type Props = {
  projectId: string
  assetName: string
  reference?: string
  bases?: boolean
  trigger: HTMLButtonElement
  used: ReadonlySet<string>
  busy: boolean
  error: string
  onClose: () => void
  progress?: string
  onChoose: (pictures: Picture[]) => void
}

export function DramaAssetGallery({ projectId, assetName, reference, bases, trigger, used, busy, error, progress, onClose, onChoose }: Props) {
  const sheet = trigger.closest<HTMLElement>('.drama-sheet')
  const host = sheet ?? trigger.closest<HTMLElement>('.drama-workspace')
  const dialog = React.useRef<HTMLDialogElement>(null)
  const creating = host?.classList.contains('drama-manual')
  const { assets, projectAssets, loading } = useAssetBrowserPool(projectId)
  const activeProject = useProjectCanvasStore(state => state.projectId)
  const canvases = useProjectCanvasStore(state => state.canvases)
  const canvasNames = React.useMemo(() => new Map(canvases.map(canvas => [canvas.id, canvas.name])), [canvases])
  const [source, setSource] = React.useState<Source>('all')
  const [query, setQuery] = React.useState('')
  const [large, setLarge] = React.useState(false)
  const multiple = reference === undefined
  const [picks, setPicks] = React.useState<Picture[]>([])
  const order = new Map<string, number>()
  picks.forEach((picture, i) => { if ('url' in picture) order.set(picture.url, i + 1) })
  const remove = (index: number) => setPicks(current => current.filter((_, i) => i !== index))
  const pick = (item: AssetRef) => {
    const picture = { url: item.renderUrl, name: item.name }
    if (!multiple) return onChoose([picture])
    const index = order.get(item.renderUrl)
    if (index) remove(index - 1)
    else setPicks(current => [...current, picture])
  }
  const upload = (files: File[]) => {
    if (busy || !files.length) return
    // Keep a pending project selection intact until the user confirms the mixed batch.
    if (picks.length) setPicks(current => [...current, ...files])
    else onChoose(files)
  }
  const search = React.useRef<HTMLInputElement>(null)
  const scroll = React.useRef<HTMLDivElement>(null)
  const pool = activeProject === projectId ? assets : projectAssets
  // Sort both sources together once, before searching or numbering same-name images.
  const images = React.useMemo(() => filterAndSortBrowserAssets(pool, { tab: 'image', query: '' }), [pool])
  const matches = React.useMemo(() => query ? filterAssets(images, { query }) : images, [images, query])
  const counts = { all: matches.length, canvas: 0, project: 0 }
  for (const item of matches) counts[sourceOf(item)]++
  const visible = source === 'all' ? matches : matches.filter(item => sourceOf(item) === source)
  const duplicateInfo = React.useMemo(() => {
    const byName = new Map<string, AssetRef[]>()
    for (const item of images) {
      const group = byName.get(item.name)
      if (group) group.push(item)
      else byName.set(item.name, [item])
    }
    const labels = new Map<string, string>()
    for (const group of byName.values()) {
      if (group.length === 1) continue
      group.forEach((item, i) => {
        const path = item.origin.source === 'project' && item.origin.relativePath.split(/[\\/]/).slice(0, -1).join('/')
        const sequence = assetText('同名图 {0} / {1}', i + 1, group.length)
        labels.set(item.renderUrl, path ? path + ' · ' + sequence : sequence)
      })
    }
    return labels
  }, [images])

  React.useLayoutEffect(() => {
    const modal = dialog.current
    modal?.showModal()
    search.current?.focus({ preventScroll: true })
    return () => {
      modal?.close()
      // The initiating button becomes visible again after the gallery unmounts.
      const owner = trigger.ownerDocument
      owner.defaultView?.requestAnimationFrame(() => {
        if (trigger.isConnected && (!creating || !owner.activeElement || owner.activeElement === owner.body || owner.activeElement === host?.closest('dialog')))
          trigger.focus({ preventScroll: true })
      })
    }
  }, [trigger, creating, host])
  React.useLayoutEffect(() => { if (scroll.current) scroll.current.scrollTop = 0 }, [source, query])
  React.useEffect(() => {
    const workspace = dialog.current ?? host?.closest('dialog')
    if (!workspace) return
    const cancel = (event: Event) => {
      if (event.target !== workspace) return
      event.preventDefault()
      event.stopPropagation()
      if (!busy) onClose()
    }
    workspace.addEventListener('cancel', cancel, true)
    return () => workspace.removeEventListener('cancel', cancel, true)
  }, [host, busy, onClose])

  if (!host) return null
  const title = bases ? assetText('选择生图底图') : creating ? assetText('选择资产图片') : multiple ? assetText('选择候选图') : assetText('选择参考图')
  const contents = <section className="drama-asset-gallery" data-large={large || undefined} role="region" aria-label={title}
    onKeyDown={event => {
      if (event.key !== 'Escape' || event.nativeEvent.isComposing) return
      event.preventDefault()
      event.stopPropagation()
      if (!busy) onClose()
    }}
    onDragOver={e => { e.preventDefault(); e.stopPropagation() }}
    onDrop={e => {
      e.preventDefault(); e.stopPropagation()
      if (e.dataTransfer.files.length && !busy) upload(sortedPictures(e.dataTransfer.files))
    }}>
    <header className="drama-gallery-heading">
      <div><h2>{title}</h2><p>{assetName}{reference !== undefined && ' · ' + reference}</p></div>
      <div className="drama-gallery-heading-actions">
        <button className="drama-gallery-density" type="button" aria-pressed={large} title={large ? assetText('切回标准缩略图') : assetText('放大缩略图对比细节')}
          onClick={() => setLarge(value => !value)}><IconZoomIn size={16} aria-hidden="true" />{assetText('大缩略图')}</button>
        <button type="button" disabled={busy} onClick={onClose} aria-label={creating ? assetText('返回添加资产') : assetText('返回资产详情')}><IconArrowLeft size={16} />{creating ? assetText('返回添加') : assetText('返回详情')}</button>
      </div>
    </header>
    <div className="drama-gallery-tools">
      <div className="drama-gallery-sources" role="group" aria-label={assetText('图片来源')}>
        {(Object.keys(sources) as Source[]).map(key =>
          <button key={key} type="button" aria-pressed={source === key} onClick={() => setSource(key)}>
            {sources[key]} <span>{counts[key]}</span>
          </button>)}
      </div>
      <label className="drama-gallery-search"><IconSearch size={16} aria-hidden="true" />
        <input ref={search} type="search" aria-label={assetText('搜索图片名称')} placeholder={assetText('搜索图片名称')} value={query} onChange={e => setQuery(e.target.value)} />
      </label>
      <label className="drama-gallery-upload" title={multiple ? assetText('可多选或拖入图片，按文件名排序') : assetText('上传一张参考图')}><IconUpload size={16} aria-hidden="true" />
        {busy ? assetText('处理中…') : <span>{assetText('上传')}<span className="drama-gallery-upload-suffix">{multiple ? assetText('图片（可多选）') : assetText('本地文件')}</span></span>}
        <input type="file" accept="image/*" multiple={multiple} aria-label={assetText('上传本地文件')} disabled={busy} onChange={e => {
          const files = sortedPictures(e.target.files ?? [])
          e.target.value = ''
          upload(files)
        }} />
      </label>
    </div>
    {progress && <p role="status" className="drama-gallery-progress">{progress}</p>}
    {error && <p role="alert" className="drama-gallery-error">{error}</p>}
    <div ref={scroll} data-asset-browser-scroll className="drama-gallery-scroll">
      {visible.length ? <div className="drama-gallery-grid">
        {visible.map(item => {
          const index = order.get(item.renderUrl)
          const picked = used.has(item.renderUrl) && !index
          const detail = duplicateInfo.get(item.renderUrl)
          const origin = item.otherCanvas ? assetText('画布 · ') + (canvasNames.get(item.canvasId ?? '') || assetText('其他场次')) : sources[item.source]
          const action = bases ? assetText('选择底图') : creating ? assetText('选择图片') : multiple ? assetText('添加候选图') : assetText('绑定参考图')
          return <div key={item.renderUrl} className="drama-gallery-tile" data-picked={!!index || picked || undefined}
            data-drama-preview-src={item.renderUrl} data-drama-preview-label={item.name}>
            <button type="button" data-asset-picker-item data-drama-preview-src={item.renderUrl} data-drama-preview-label={item.name}
              aria-label={action + ' · ' + item.name + ' · ' + origin + (detail ? ' · ' + detail : '')}
              disabled={busy || picked} title={picked ? assetText('已选用此图') : action + ' · ' + item.name}
              aria-pressed={multiple ? !!index : undefined} onClick={() => pick(item)}>
              <span className="drama-gallery-art">
                <AssetBrowserThumb asset={item.thumbUrl ? { ...item, thumbUrl: undefined } : item} playSize={24} active tileSize={large ? 540 : 280} />
              </span>
              <span className="drama-gallery-caption">
                <strong>{item.name}</strong>
                <small>{origin}{detail && ' · ' + detail}</small>
              </span>
            </button>
            {picked && <span className="drama-gallery-used"><IconCheck size={13} />{multiple ? assetText('已添加') : assetText('当前参考')}</span>}
            {index && <span className="drama-gallery-used is-new"><IconCheck size={13} />{index}</span>}
          </div>
        })}
      </div> : <div className="drama-gallery-empty" role="status">
        <IconPhoto size={30} stroke={1.5} aria-hidden="true" />
        <p>{loading ? assetText('正在读取图片…') : query ? assetText('没有匹配的图片') : assetText('这里还没有图片')}</p>
        {query && <button type="button" onClick={() => { setQuery(''); search.current?.focus() }}>{assetText('清除搜索')}</button>}
      </div>}
    </div>
    {multiple && <footer className="drama-gallery-confirm">
      <div>
        <strong role="status">{picks.length ? assetText('已选 ') + picks.length + assetText(' 张') : assetText('可多选')}</strong>
        <small>{bases ? assetText('第一张用作人物底图，可切换，不加入候选图') : assetText('按点选顺序添加，可跨来源选择')}</small>
      </div>
      {!!picks.length && <>
        <div className="drama-gallery-picks" aria-label={assetText('已选图片')}>
          {picks.map((picture, i) => <button type="button" key={i} disabled={busy} onClick={() => remove(i)}
            title={assetText('移除 ') + picture.name} aria-label={assetText('移除第 ') + (i + 1) + assetText(' 张 · ') + picture.name}>
            {i + 1}. {picture.name} ×
          </button>)}
        </div>
        <button type="button" disabled={busy} onClick={() => setPicks([])}>{assetText('清空选择')}</button>
      </>}
      <button type="button" className="primary" disabled={busy || !picks.length} onClick={() => onChoose(picks)}>
        {bases ? assetText('选用 ') + picks.length + assetText(' 张底图') : creating ? assetText('选择 ') + picks.length + assetText(' 张图片') : assetText('添加 ') + picks.length + assetText(' 张候选图')}
      </button>
    </footer>}
  </section>
  return createPortal(sheet ? contents : <dialog className="drama-gallery-dialog" ref={dialog} aria-label={title}>{contents}</dialog>, host)
}
