import React from 'react'
import { createPortal } from 'react-dom'
import { IconArrowLeft, IconCheck, IconPhoto, IconSearch, IconUpload, IconZoomIn } from '@tabler/icons-react'
import { AssetBrowserThumb } from '../assets/AssetBrowserThumb'
import { filterAndSortBrowserAssets } from '../assets/assetBrowserModel'
import { filterAssets, type AssetRef, type AssetSource } from '../assets/assetTypes'
import { useAssetPool } from '../assets/useAssetPool'
import { useProjectCanvasStore } from '../project/projectCanvasStore'
import './dramaAssetPicker.css'

const sources = { all: '全部', canvas: '当前画布', project: '项目素材' } as const
type Source = AssetSource | 'all'
type Props = {
  projectId: string
  assetName: string
  reference?: string
  trigger: HTMLButtonElement
  used: ReadonlySet<string>
  busy: boolean
  error: string
  onClose: () => void
  onPick: (asset: AssetRef) => void
  onUpload: (file: File) => void
}

export function DramaAssetGallery({ projectId, assetName, reference, trigger, used, busy, error, onClose, onPick, onUpload }: Props) {
  const host = trigger.closest<HTMLElement>('.drama-sheet')
  const creating = host?.classList.contains('drama-manual')
  const { assets, projectAssets, loading } = useAssetPool(projectId)
  const activeProject = useProjectCanvasStore(state => state.projectId)
  const [source, setSource] = React.useState<Source>('all')
  const [query, setQuery] = React.useState('')
  const [large, setLarge] = React.useState(false)
  const search = React.useRef<HTMLInputElement>(null)
  const scroll = React.useRef<HTMLDivElement>(null)
  const pool = activeProject === projectId ? assets : projectAssets
  // Sort both sources together once, before searching or numbering same-name images.
  const images = React.useMemo(() => filterAndSortBrowserAssets(pool, { tab: 'image', query: '' }), [pool])
  const matches = React.useMemo(() => query ? filterAssets(images, { query }) : images, [images, query])
  const counts = { all: matches.length, canvas: 0, project: 0 }
  for (const item of matches) counts[item.source]++
  const visible = source === 'all' ? matches : matches.filter(item => item.source === source)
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
        const sequence = `同名图 ${i + 1} / ${group.length}`
        labels.set(item.renderUrl, path ? path + ' · ' + sequence : sequence)
      })
    }
    return labels
  }, [images])

  React.useLayoutEffect(() => {
    search.current?.focus({ preventScroll: true })
    return () => {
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
    const workspace = host?.closest('dialog')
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
  const title = creating ? '选择资产图片' : reference === undefined ? '选择候选图' : '选择参考图'
  return createPortal(<section className="drama-asset-gallery" data-large={large || undefined} role="region" aria-label={title}
    onKeyDown={event => {
      if (event.key !== 'Escape' || event.nativeEvent.isComposing) return
      event.preventDefault()
      event.stopPropagation()
      if (!busy) onClose()
    }}
    onDragOver={e => { e.preventDefault(); e.stopPropagation() }}
    onDrop={e => {
      e.preventDefault(); e.stopPropagation()
      const file = e.dataTransfer.files[0]
      if (file && !busy) onUpload(file)
    }}>
    <header className="drama-gallery-heading">
      <div><h2>{title}</h2><p>{assetName}{reference !== undefined && ' · ' + reference}</p></div>
      <div className="drama-gallery-heading-actions">
        <button className="drama-gallery-density" type="button" aria-pressed={large} title={large ? '切回标准缩略图' : '放大缩略图对比细节'}
          onClick={() => setLarge(value => !value)}><IconZoomIn size={16} aria-hidden="true" />大缩略图</button>
        <button type="button" disabled={busy} onClick={onClose} aria-label={creating ? '返回添加资产' : '返回资产详情'}><IconArrowLeft size={16} />{creating ? '返回添加' : '返回详情'}</button>
      </div>
    </header>
    <div className="drama-gallery-tools">
      <div className="drama-gallery-sources" role="group" aria-label="图片来源">
        {(Object.keys(sources) as Source[]).map(key =>
          <button key={key} type="button" aria-pressed={source === key} onClick={() => setSource(key)}>
            {sources[key]} <span>{counts[key]}</span>
          </button>)}
      </div>
      <label className="drama-gallery-search"><IconSearch size={16} aria-hidden="true" />
        <input ref={search} type="search" aria-label="搜索图片名称" placeholder="搜索图片名称" value={query} onChange={e => setQuery(e.target.value)} />
      </label>
      <label className="drama-gallery-upload" title="上传本地文件"><IconUpload size={16} aria-hidden="true" />
        {busy ? '处理中…' : <span>上传<span className="drama-gallery-upload-suffix">本地文件</span></span>}
        <input type="file" accept="image/*" aria-label="上传本地文件" disabled={busy} onChange={e => {
          const file = e.target.files?.[0]
          if (file) onUpload(file)
          e.target.value = ''
        }} />
      </label>
    </div>
    {error && <p role="alert" className="drama-gallery-error">{error}</p>}
    <div ref={scroll} data-asset-browser-scroll className="drama-gallery-scroll">
      {visible.length ? <div className="drama-gallery-grid">
        {visible.map(item => {
          const picked = used.has(item.renderUrl)
          const detail = duplicateInfo.get(item.renderUrl)
          const action = creating ? '选择图片' : reference === undefined ? '添加候选图' : '绑定参考图'
          return <div key={item.renderUrl} className="drama-gallery-tile" data-picked={picked || undefined}
            data-drama-preview-src={item.renderUrl} data-drama-preview-label={item.name}>
            <button type="button" data-asset-picker-item data-drama-preview-src={item.renderUrl} data-drama-preview-label={item.name}
              aria-label={action + ' · ' + item.name + (detail ? ' · ' + detail : '')}
              disabled={busy || picked} title={picked ? '已选用此图' : action + ' · ' + item.name}
              onClick={() => onPick(item)}>
              <span className="drama-gallery-art">
                <AssetBrowserThumb asset={item.thumbUrl ? { ...item, thumbUrl: undefined } : item} playSize={24} active tileSize={large ? 540 : 280} />
              </span>
              <span className="drama-gallery-caption">
                <strong>{item.name}</strong>
                <small>{sources[item.source]}{detail && ' · ' + detail}</small>
              </span>
            </button>
            {picked && <span className="drama-gallery-used"><IconCheck size={13} />{reference === undefined ? '已添加' : '当前参考'}</span>}
          </div>
        })}
      </div> : <div className="drama-gallery-empty" role="status">
        <IconPhoto size={30} stroke={1.5} aria-hidden="true" />
        <p>{loading ? '正在读取图片…' : query ? '没有匹配的图片' : '这里还没有图片'}</p>
        {query && <button type="button" onClick={() => { setQuery(''); search.current?.focus() }}>清除搜索</button>}
      </div>}
    </div>
  </section>, host)
}
