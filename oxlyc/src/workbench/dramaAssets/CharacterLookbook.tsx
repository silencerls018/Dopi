import { useLayoutEffect, useMemo, useRef } from 'react'
import { IconPlus, IconUser } from '@tabler/icons-react'
import { dramaCardImage } from '../../../electron/shared/drama/imageVersions'
import type { CharacterGroup } from './characterLooks'
import type { LibraryDocument } from './librarySession'
import type { DramaAsset } from './model'
import './characterLookbook.css'

type Props = {
  group?: CharacterGroup
  doc: LibraryDocument
  asset: DramaAsset
  onLook: (id: string) => void
  onScene: (id: string) => void
  onAdd?: () => void
}

export function CharacterLookbook({ group, doc, asset, onLook, onScene, onAdd }: Props) {
  const name = group?.name || asset.subject || asset.name
  const looks = group?.looks ?? []
  const scenes = useMemo(() => new Map(doc.library.scenes.map(scene => [scene.id, scene.name])), [doc.library.scenes])
  const list = useRef<HTMLUListElement>(null)
  useLayoutEffect(() => {
    const rail = list.current
    const current = rail?.querySelector<HTMLElement>('[data-current]')
    if (!rail || !current) return
    if (rail.scrollWidth > rail.clientWidth) {
      const { left, right } = current.getBoundingClientRect()
      const frame = rail.getBoundingClientRect()
      if (left < frame.left) rail.scrollLeft += left - frame.left
      else if (right > frame.right) rail.scrollLeft += right - frame.right
    } else {
      const panel = rail.closest<HTMLElement>('.inspector-lookbook')
      if (!panel || panel.scrollHeight <= panel.clientHeight) return
      const frame = panel.getBoundingClientRect()
      const item = current.getBoundingClientRect()
      if (item.top < frame.top || item.bottom > frame.bottom) panel.scrollTop += item.top - frame.top
    }
  }, [asset.id])
  return <section className="drama-lookbook" aria-label={name + ' · 全剧造型'}>
    <header className="drama-lookbook-heading"><h3>全剧造型</h3><span>{looks.length} 套</span></header>
    {onAdd && <button className="variant-add" type="button" onClick={onAdd}><IconPlus size={16} aria-hidden="true" />添加造型或状态</button>}
    <ul className="drama-look-list" ref={list}>
      {looks.map(({ asset: look, episodes }) => {
        const record = doc.generation[look.id]
        const { image, label: status } = dramaCardImage(record)
        const title = look.variant.trim() || look.name
        const selected = look.id === asset.id
        return <li key={look.id} className="drama-look" data-current={selected || undefined}>
          <button type="button" className="drama-look-select" aria-pressed={selected} aria-label={'查看造型 · ' + title}
            data-drama-preview-src={image?.url} data-drama-preview-label={image ? look.name + ' · ' + status : undefined} data-drama-preview-asset={look.id}
            onClick={() => onLook(look.id)}>
            <span className="drama-look-thumb">{image
              ? <img src={image.url} alt="" draggable={false} />
              : <IconUser size={21} stroke={1.4} aria-hidden="true" />}</span>
            <span className="drama-look-caption"><strong>{title}</strong><small>{status}</small></span>
          </button>
          <div className="drama-look-appearances">
            {episodes.length ? episodes.map(({ episode, scenes: appearances }) => <div className="drama-look-episode" key={episode ?? ''}>
              <span>{episode === null ? '场次' : '第' + episode + '集'}</span>
              <div>{appearances.map(scene => <button type="button" key={scene.id} onClick={() => onScene(scene.id)}
                aria-label={'查看场次 ' + scene.id + ' · ' + title}
                title={[scene.id, scenes.get(scene.id)].filter(Boolean).join(' · ')}>{episode && /^\d+[A-Z]?$/iu.test(scene.label) ? scene.label + '场' : scene.label}</button>)}</div>
            </div>) : <span>未记录出场场次</span>}
          </div>
        </li>
      })}
    </ul>
  </section>
}
