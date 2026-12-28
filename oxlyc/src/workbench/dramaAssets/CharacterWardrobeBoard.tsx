import { assetText } from './assetText'
import { useEffect, useId, useMemo, useRef, useState, type CSSProperties } from 'react'
import { IconHanger, IconMinus, IconPlus, IconUsers } from '@tabler/icons-react'
import { dramaCardImage, namedDramaImages } from '../../../electron/shared/drama/imageVersions'
import { getWheelZoomFactor } from '../generationCanvas/components/generationCanvasGeometry'
import { useHoverMediaPreview } from '../../media/useHoverMediaPreview'
import { boardAssetStatus, boardStatusNames } from './assetBoardSearch'
import type { CharacterGroup } from './characterLooks'
import { resolveDramaImagePreview, type DramaImagePreview } from './dramaImagePreview'
import type { LibraryDocument } from './librarySession'
import type { DramaAsset } from './model'
import './characterWardrobeBoard.css'

type Props = {
  groups: CharacterGroup[]
  visible: DramaAsset[]
  doc: LibraryDocument
  selected: string
  filtered: boolean
  onSelect?: (id: string) => void
  onInspect: (id: string, section?: 'versions') => void
  onPreview: (preview: DramaImagePreview) => void
  onScene: (scene: string) => void
  onClearFilters: () => void
}

export function CharacterWardrobeBoard({ groups, visible, doc, selected, filtered, onSelect, onInspect, onPreview, onScene, onClearFilters }: Props) {
  const prefix = useId()
  const gallery = useRef<HTMLDivElement>(null)
  const [active, setActive] = useState('')
  const [zoom, setZoom] = useState(1)
  const shown = useMemo(() => {
    const ids = new Set(visible.map(a => a.id))
    return groups.map(group => ({ ...group, total: group.looks.length, looks: group.looks.filter(look => ids.has(look.asset.id)) }))
      .filter(group => group.looks.length)
      .sort((a, b) => b.looks.length - a.looks.length)
  }, [groups, visible])
  const scenes = useMemo(() => new Map(doc.library.scenes.map(scene => [scene.id, scene.name])), [doc.library.scenes])
  const current = shown.some(group => group.key === active) ? active : shown[0]?.key
  const previewRoot = useHoverMediaPreview<HTMLDivElement>(target => resolveDramaImagePreview(target, onPreview))
  const totalLabel = (count: number, total: number) => count === total ? String(total) : count + ' / ' + total
  const jump = (key: string) => {
    const section = gallery.current?.ownerDocument.getElementById(prefix + key)
    const scroll = gallery.current
    if (!section || !scroll) return
    scroll.scrollTop += section.getBoundingClientRect().top - scroll.getBoundingClientRect().top - 12
    setActive(key)
  }
  const onScroll = () => {
    const scroll = gallery.current
    if (!scroll) return
    const top = scroll.getBoundingClientRect().top + 20
    const sections = [...scroll.querySelectorAll<HTMLElement>('[data-character-group]')]
    const row = sections.filter(el => el.getBoundingClientRect().top <= top && el.getBoundingClientRect().bottom > top)
    // Side-by-side groups can share a row, and the last row can be shorter than the viewport.
    setActive(previous => {
      const target = scroll.ownerDocument.getElementById(prefix + previous)
      if (target && scroll.scrollTop + scroll.clientHeight >= scroll.scrollHeight - 1 &&
        target.getBoundingClientRect().bottom > top && target.getBoundingClientRect().top < top + scroll.clientHeight) return previous
      if (row.some(el => el.dataset.characterGroup === previous)) return previous
      return row[0]?.dataset.characterGroup || sections.find(el => el.getBoundingClientRect().bottom > top)?.dataset.characterGroup || ''
    })
  }
  const changeZoom = (factor: number) => setZoom(value => Math.max(.7, Math.min(1.8, Math.round(value * factor * 100) / 100)))
  useEffect(() => {
    const scroll = gallery.current
    if (!scroll) return
    const wheel = (event: WheelEvent) => {
      if (!(event.ctrlKey || event.metaKey)) return
      event.preventDefault()
      changeZoom(getWheelZoomFactor(event))
    }
    scroll.addEventListener('wheel', wheel, { passive: false })
    return () => scroll.removeEventListener('wheel', wheel)
  }, [])
  const zoomControls = <div className="wardrobe-zoom" role="group" aria-label={assetText('造型册缩放')} title={assetText('Ctrl + 滚轮缩放')}>
    <button type="button" aria-label={assetText('缩小造型册')} disabled={zoom <= .7} onClick={() => changeZoom(1 / 1.2)}><IconMinus size={14} /></button>
    <button type="button" aria-label={assetText('重置造型册缩放')} onClick={() => setZoom(1)}>{Math.round(zoom * 100)}%</button>
    <button type="button" aria-label={assetText('放大造型册')} disabled={zoom >= 1.8} onClick={() => changeZoom(1.2)}><IconPlus size={14} /></button>
  </div>

  return <div className="character-wardrobe" role="region" aria-label={assetText('角色造型册')} ref={previewRoot}>
    <div className="wardrobe-layout">
      {shown.length > 0 && <nav className="wardrobe-index" aria-label={assetText('角色索引')}>
        <div className="wardrobe-index-heading"><h2><IconUsers size={16} aria-hidden="true" />{assetText('角色目录')}</h2><span>{assetText('造型')}</span></div>
        <div className="wardrobe-index-list">{shown.map(group =>
          <button key={group.key} type="button" aria-current={current === group.key ? 'true' : undefined}
            onClick={() => jump(group.key)}><span>{group.name}</span><small>{totalLabel(group.looks.length, group.total)}</small></button>
        )}</div>
        <div className="wardrobe-index-footer">{zoomControls}</div>
      </nav>}
      {shown.length > 0 && <div className="wardrobe-mobile-bar">
        <label><IconUsers size={16} aria-hidden="true" /><select aria-label={assetText('跳转到角色')} value={current} onChange={event => jump(event.target.value)}>
          {shown.map(group => <option value={group.key} key={group.key}>{group.name} · {totalLabel(group.looks.length, group.total)} {assetText('套')}</option>)}
        </select></label>{zoomControls}
      </div>}
      <div className="wardrobe-scroll" tabIndex={0} ref={gallery} onScroll={onScroll} aria-label={assetText('按角色浏览造型')}>
        {shown.length ? <div className="wardrobe-scale" style={{ '--wardrobe-scale': zoom } as CSSProperties}>
          <div className="wardrobe-groups">
            {shown.map(group => <section key={group.key} id={prefix + group.key} aria-labelledby={prefix + '-name-' + group.key}
              data-character-group={group.key} className="wardrobe-group" data-size={group.looks.length === 1 ? 'one' : group.looks.length === 2 ? 'two' : 'many'}>
              <header className="wardrobe-heading">
                <h2 id={prefix + '-name-' + group.key}>{group.name}</h2>
                <span>{totalLabel(group.looks.length, group.total)} {assetText('套造型')}</span>
              </header>
              <div className="wardrobe-looks">{group.looks.map(({ asset, episodes }) => {
                const record = doc.generation[asset.id]
                const { image, role, label } = dramaCardImage(record)
                const versionCount = namedDramaImages(asset.name, record).length
                const status = boardAssetStatus(asset, record, role)
                const title = asset.variant.trim() || (asset.name !== group.name ? asset.name : assetText('默认造型'))
                const previewLabel = group.name + ' · ' + title + ' · ' + label
                return <article id={'drama-card-' + asset.id} key={asset.id} className="wardrobe-look"
                  data-character-look={asset.id} data-selected={asset.id === selected || undefined}>
                  <button type="button" className="wardrobe-look-open drama-name" aria-label={assetText('查看 ') + asset.name}
                    title={assetText('查看造型详情 · ') + title} data-drama-preview-src={image?.url} data-drama-preview-label={previewLabel} data-drama-preview-asset={asset.id}
                    onClick={() => { onSelect?.(asset.id); onInspect(asset.id) }}>
                    <span className="wardrobe-art" data-empty={!image || undefined}>
                      {image ? <img src={image.url} alt="" loading="lazy" draggable={false} /> : <IconHanger size={34} stroke={1.25} aria-hidden="true" />}
                    </span>
                    <strong>{title}</strong>
                  </button>
                  <div className="wardrobe-status-row">
                    <span className="wardrobe-status drama-card-status" data-status={status}>{assetText(boardStatusNames[status])}</span>
                    {versionCount > 1 && <button type="button" className="wardrobe-versions" onClick={() => onInspect(asset.id, 'versions')}
                      aria-label={asset.name + assetText(' · 图片版本（') + versionCount + '）'}>{assetText('图片版本（')}{versionCount}）</button>}
                  </div>
                  <div className="wardrobe-appearances">
                    {episodes.length ? episodes.map(({ episode, scenes: appearances }) => <div key={episode ?? ''}>
                      <small>{episode ? assetText('第{0}集', episode) : assetText('场次')}</small>
                      {appearances.map(scene => <button type="button" key={scene.id} data-wardrobe-scene={scene.id}
                        aria-label={assetText('查看场次 ') + scene.id + ' · ' + title} title={scene.id + (scenes.get(scene.id) ? ' · ' + scenes.get(scene.id) : '')}
                        onClick={() => onScene(scene.id)}>{scene.label}</button>)}
                    </div>) : <small>{assetText('未记录场次')}</small>}
                  </div>
                </article>
              })}</div>
            </section>)}
          </div>
        </div> : <div className="wardrobe-empty"><IconUsers size={30} stroke={1.4} aria-hidden="true" />
          <p role="status">{filtered ? assetText('没有符合筛选条件的角色造型') : assetText('还没有角色造型')}</p>
          {filtered && <button type="button" onClick={onClearFilters}>{assetText('清除筛选')}</button>}
        </div>}
      </div>
    </div>
  </div>
}
