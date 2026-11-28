import { isProductionAsset } from '../../../electron/shared/drama/productionRules'
import React from 'react'
import { IconArrowUpRight, IconBooks, IconBox, IconBuildingSkyscraper, IconGripVertical, IconTrash, IconUser } from '@tabler/icons-react'
import type { DramaAsset } from './model'
import { categoryNames, type LibraryDocument, type Point } from './librarySession'
import { clearPinnedCards, layoutAssetBoard, reportNodeId } from './assetBoardLayout'
import { canvasDragExceededThreshold } from '../generationCanvas/components/canvasPointerGestureModel'
import { useAssetBoardViewport } from './useAssetBoardViewport'
import { useHoverMediaPreview } from '../../media/useHoverMediaPreview'
import { resolveDramaImagePreview, type DramaImagePreview } from './dramaImagePreview'
import { dramaCardImage, dramaReservedAssetNames, namedDramaImages } from '../../../electron/shared/drama/imageVersions'
import { boardAssetStatus, boardStatusNames } from './assetBoardSearch'
import type { SceneVariant, SceneVariantGroup } from './sceneVariants'

const categoryIcons = { character: IconUser, scene: IconBuildingSkyscraper, prop: IconBox }
const arrowSteps: Record<string, Point> = {
  ArrowLeft: { x: -1, y: 0 }, ArrowRight: { x: 1, y: 0 }, ArrowUp: { x: 0, y: -1 }, ArrowDown: { x: 0, y: 1 },
}

type Drag = { id: string; point: Point }
type Gesture = { id: string; pointerId: number; start: Point; startClient: Point; client: Point; origin: Point; next: Point; moved: boolean }

type SceneBoardVersion = { group: SceneVariantGroup; version: SceneVariant }

function boardClusters(cards: DramaAsset[], versions: ReadonlyMap<string, SceneBoardVersion>) {
  const clusters: { group?: SceneVariantGroup; cards: DramaAsset[] }[] = []
  const locations = new Map<string, DramaAsset[]>()
  for (const card of cards) {
    const group = versions.get(card.id)?.group
    if (!group) {
      clusters.push({ cards: [card] })
      continue
    }
    const siblings = locations.get(group.id)
    if (siblings) siblings.push(card)
    else {
      const first = [card]
      locations.set(group.id, first)
      clusters.push({ group, cards: first })
    }
  }
  return clusters
}

export function AssetBoard({
  doc, visible, sceneVersions, filtered, grouped, viewKey, selected, onSelect, onInspect, onPreview, onScene, openReport, onRemoveReport, onMove, onClearFilters,
}: {
  doc: LibraryDocument
  visible: DramaAsset[]
  sceneVersions: ReadonlyMap<string, SceneBoardVersion>
  filtered: boolean
  grouped: boolean
  viewKey?: string
  selected: string
  onSelect?: (id: string) => void
  onInspect: (id: string) => void
  onPreview: (preview: DramaImagePreview) => void
  onScene: (scene: string) => void
  openReport: () => void
  onRemoveReport: () => void
  onClearFilters: () => void
  onMove: (id: string, point: Point) => Promise<void>
}) {
  const viewport = useAssetBoardViewport(viewKey)
  const board = viewport.board
  const plane = React.useRef<HTMLDivElement | null>(null)
  const previewRef = useHoverMediaPreview<HTMLDivElement>(hovered => resolveDramaImagePreview(hovered, onPreview))
  const setPlane = React.useCallback((element: HTMLDivElement | null) => { plane.current = element; previewRef(element) }, [previewRef])
  const [viewportWidth, setViewportWidth] = React.useState(800)
  const [heights, setHeights] = React.useState(new Map<string, number>())
  const showReport = !filtered && !doc.reportNodeRemoved
  const groups = React.useMemo(() => (grouped
    ? (['character', 'scene', 'prop'] as const).map(category => ({ category, cards: visible.filter(a => a.category === category) }))
        .filter(group => group.cards.length)
    : [{ category: null, cards: visible }]).map(({ category, cards }) => {
      const clusters = boardClusters(cards, sceneVersions)
      return { category, clusters, ids: clusters.flatMap(cluster => cluster.cards.map(a => a.id)) }
    }), [grouped, visible, sceneVersions])
  const ids = React.useMemo(() => [...(showReport ? [reportNodeId] : []), ...groups.flatMap(group => group.ids)], [showReport, groups])
  React.useLayoutEffect(() => {
    const surface = board.current
    if (!surface || !plane.current) return
    const cards = Array.from(plane.current.querySelectorAll<HTMLElement>('[data-board-node]'))
    const measure = () => {
      if (surface.clientWidth) setViewportWidth(surface.clientWidth)
      const sizes = new Map(cards.map(card => [card.dataset.boardNode!, card.offsetHeight]))
      setHeights(old => old.size === sizes.size && [...sizes].every(([id, h]) => old.get(id) === h) ? old : sizes)
    }
    measure()
    const observer = new ResizeObserver(measure)
    observer.observe(surface)
    for (const card of cards) observer.observe(card)
    return () => observer.disconnect()
  }, [ids, board])
  const layout = React.useMemo(() => layoutAssetBoard(ids, viewportWidth, heights, doc.layout, grouped
    ? groups.flatMap(group => group.category ? [{ category: group.category, ids: group.ids }] : [])
    : undefined), [ids, viewportWidth, heights, doc.layout, groups, grouped])
  const [drag, setDrag] = React.useState<Drag | null>(null)
  const gesture = React.useRef<Gesture | null>(null)
  const panFrame = React.useRef(0)
  const suppressClick = React.useRef('')
  React.useLayoutEffect(() => {
    gesture.current = null
    setDrag(null)
    const escape = (event: KeyboardEvent) => {
      if (event.key !== 'Escape' || !gesture.current) return
      if (gesture.current.moved) suppressClick.current = gesture.current.id
      gesture.current = null
      setDrag(null)
      event.preventDefault()
      event.stopPropagation()
    }
    const host = board.current?.ownerDocument.defaultView
    host?.addEventListener('keydown', escape, true)
    return () => {
      host?.removeEventListener('keydown', escape, true)
      cancelAnimationFrame(panFrame.current)
      panFrame.current = 0
    }
  }, [viewKey, board])
  const position = (id: string) => drag?.id === id ? drag.point : layout.positions.get(id)!
  const commit = (id: string, drop: Point) => {
    const point = clearPinnedCards(id, drop, layout.cardWidth, heights.get(id) || 190, layout.positions, heights, doc.layout, layout.nodeWidth)
    const saving = { id, point }
    setDrag(saving)
    void onMove(id, point).finally(() => setDrag(current => current === saving ? null : current))
  }
  const move = (current: Gesture) => {
    if (!current.moved && !canvasDragExceededThreshold(current.startClient.x, current.startClient.y, current.client.x, current.client.y)) return
    const cursor = viewport.worldPoint(current.client)
    const dx = cursor.x - current.start.x
    const dy = cursor.y - current.start.y
    current.moved = true
    current.next = { x: Math.max(0, Math.round(current.origin.x + dx)), y: Math.max(0, Math.round(current.origin.y + dy)) }
    setDrag({ id: current.id, point: current.next })
  }
  // Pointer capture keeps the card attached to the cursor as the board scrolls under it.
  function panAtEdge() {
    panFrame.current = 0
    const current = gesture.current
    const surface = board.current
    if (!current?.moved || !surface) return
    const bounds = surface.getBoundingClientRect()
    const speed = (cursor: number, low: number, high: number) =>
      cursor < low + 28 ? -Math.min(15, Math.ceil((low + 28 - cursor) / 2)) :
      cursor > high - 28 ? Math.min(15, Math.ceil((cursor - high + 28) / 2)) : 0
    const dx = speed(current.client.x, bounds.left, bounds.right)
    const dy = speed(current.client.y, bounds.top, bounds.bottom)
    const scrollX = current.next.x === 0 && dx < 0 ? 0 : dx
    const scrollY = current.next.y === 0 && dy < 0 ? 0 : dy
    if (scrollX || scrollY) {
      viewport.panBy(-scrollX, -scrollY)
      move(current)
      panFrame.current = requestAnimationFrame(panAtEdge)
    }
  }
  const cancel = (event: React.PointerEvent) => {
    if (gesture.current?.pointerId !== event.pointerId) return
    gesture.current = null
    setDrag(null)
  }
  const cardProps = (id: string) => {
    const { x, y } = position(id)
    return {
      'data-board-node': id,
      'data-dragging': drag?.id === id || undefined,
      style: { left: x, top: y, width: layout.nodeWidth(id) },
      onPointerDown(event: React.PointerEvent<HTMLElement>) {
        if (!event.isPrimary || event.button !== 0 || gesture.current) return
        suppressClick.current = ''
        const button = (event.target as Element).closest('button')
        if (button && !button.matches('.drama-grip, .drama-art, .drama-name')) return
        const origin = position(id)
        const client = { x: event.clientX, y: event.clientY }
        gesture.current = { id, origin, next: origin, pointerId: event.pointerId, startClient: client, client, start: viewport.worldPoint(client), moved: false }
        const capture = button ?? event.currentTarget
        capture.setPointerCapture(event.pointerId)
      },
      onPointerMove(event: React.PointerEvent) {
        const current = gesture.current
        if (current?.id !== id || current.pointerId !== event.pointerId) return
        current.client = { x: event.clientX, y: event.clientY }
        move(current)
        if (current.moved && !panFrame.current) panFrame.current = requestAnimationFrame(panAtEdge)
      },
      onPointerUp(event: React.PointerEvent) {
        const current = gesture.current
        if (current?.id !== id || current.pointerId !== event.pointerId) return
        gesture.current = null
        if (!current.moved) return
        suppressClick.current = id
        if (current.origin.x === current.next.x && current.origin.y === current.next.y) setDrag(null)
        else commit(id, current.next)
      },
      onPointerCancel: cancel,
      onLostPointerCapture: cancel,
      onClickCapture(event: React.MouseEvent) {
        if (suppressClick.current === id && event.detail > 0) {
          event.preventDefault()
          event.stopPropagation()
        }
      },
      onDoubleClickCapture(event: React.MouseEvent) {
        if (suppressClick.current === id) event.stopPropagation()
      },
    }
  }
  const handle = (id: string) => (
    <button type="button" className="drama-grip" aria-label="拖动节点" aria-keyshortcuts="ArrowUp ArrowDown ArrowLeft ArrowRight"
      title="拖动节点，也可用方向键移动，按住 Shift 加快"
      onKeyDown={event => {
        const direction = arrowSteps[event.key]
        if (!direction || event.ctrlKey || event.altKey || event.metaKey) return
        event.preventDefault()
        event.stopPropagation()
        const from = position(id)
        const step = event.shiftKey ? 32 : 8
        commit(id, { x: Math.max(0, from.x + direction.x * step), y: Math.max(0, from.y + direction.y * step) })
      }}>
      <IconGripVertical size={17} />
    </button>
  )
  const active = doc.library.assets.filter(isProductionAsset)
  const reservedNames = React.useMemo(() => dramaReservedAssetNames(doc.library.assets), [doc.library.assets])
  const ready = active.filter(a => doc.generation[a.id]?.selected).length
  const renderCard = (asset: DramaAsset) => {
    const record = doc.generation[asset.id]
    const { image, role: preview, label } = dramaCardImage(record)
    const sceneVersion = sceneVersions.get(asset.id)
    const scenes = sceneVersion?.version.sceneIds ?? [...new Set(asset.usages.map(u => u.sceneId))]
    const displayName = sceneVersion ? sceneVersion.group.name + ' · ' + sceneVersion.version.label : asset.name
    const imageName = preview === 'candidate' ? namedDramaImages(asset.name, record, reservedNames).find(version => version.image === image)?.name : displayName
    const imageLabel = (imageName || displayName) + ' · ' + label
    const status = boardAssetStatus(asset, record, preview)
    const CategoryIcon = categoryIcons[asset.category]
    const suffix = asset.variant && ['（' + asset.variant + '）', '(' + asset.variant + ')'].find(ending => asset.name.endsWith(ending))
    const variant = asset.variant && !asset.name.includes(asset.variant) ? asset.variant : ''
    return (
      <article {...cardProps(asset.id)} key={asset.id} id={'drama-card-' + asset.id} tabIndex={0}
        aria-label={displayName} data-scene-group={sceneVersion?.group.id}
        data-drama-preview-src={image?.url} data-drama-preview-label={image ? imageLabel : undefined}
        data-category={asset.category} data-preview={preview} data-status={status}
        className={'drama-card' + (selected === asset.id ? ' is-selected' : '')}
        onClick={event => {
          if ((event.target as Element).closest('button')) return
          event.currentTarget.focus({ preventScroll: true })
          onSelect?.(asset.id)
        }}
        onKeyDown={event => {
          if (event.target === event.currentTarget && event.key === 'Enter') { event.preventDefault(); onInspect(asset.id) }
        }}
        onDoubleClick={() => onInspect(asset.id)}>
        {sceneVersion && <div className="drama-scene-family">
          <span>{sceneVersion.group.name}</span><small>全剧 {sceneVersion.group.versions.length} 版</small>
        </div>}
        <div className="drama-card-head">{!sceneVersion && <span>{categoryNames[asset.category]}</span>}
          <small className="drama-card-status" data-status={status}>{boardStatusNames[status]}</small>
        </div>
        {handle(asset.id)}
        <button type="button" className="drama-art" data-preview={preview} data-has-image={!!image} onClick={() => onInspect(asset.id)}
          aria-label={'查看 ' + displayName} title={preview === 'candidate' ? '查看候选图' : '查看资产详情'}>
          {image ? <img src={image.url} alt={imageLabel} draggable={false} />
            : <CategoryIcon size={24} stroke={1.5} />}
        </button>
        <div className="drama-card-title">
          <button type="button" className="drama-name" onClick={() => onInspect(asset.id)}>{sceneVersion ? sceneVersion.version.label : suffix
            ? <>{asset.name.slice(0, -suffix.length)}<span className="drama-variant">{suffix}</span></>
            : asset.name}</button>
          {!sceneVersion && variant && <span className="drama-variant">{variant}</span>}
        </div>
        {sceneVersion?.version.evidence.length ? <ul className="drama-scene-evidence" aria-label="可见差异">
          {sceneVersion.version.evidence.map(({ kind, text }) => <li key={kind} title={text}>
            <small>{kind}</small><span>{text}</span>
          </li>)}
        </ul> : null}
        <div className="drama-tags">
          {scenes.length > 0 && <span className="drama-tags-label">场次</span>}
          {scenes.slice(0, 4).map(scene => (
            <button type="button" key={scene} onClick={() => onScene(scene)} title={'在总表查看 ' + scene}>{scene}</button>
          ))}
          {scenes.length > 4 && <button type="button" onClick={() => onInspect(asset.id)} title="查看所有出现场次">+{scenes.length - 4}</button>}
          {!scenes.length && <small>仅作参考</small>}
        </div>
      </article>
    )
  }
  return (
    <div ref={board} className="drama-board" aria-label="资产画布" aria-description="滚轮缩放，拖动空白平移。短按空格看图，按住空格移动画布。"
      role="region" tabIndex={0} {...viewport.stageEvents}>
      <div ref={setPlane} className="drama-plane" style={{
        width: Math.max(layout.width, drag ? drag.point.x + layout.nodeWidth(drag.id) + 20 : 0),
        height: Math.max(layout.height, drag ? drag.point.y + (heights.get(drag.id) || 190) + 20 : 0),
      }}>
        {showReport && (
          <article {...cardProps(reportNodeId)} className="drama-card drama-report-card"
            data-compact={layout.nodeWidth(reportNodeId) < 620} data-icon-action={layout.nodeWidth(reportNodeId) < 370}
            tabIndex={0} aria-label="全剧总表节点"
            onDoubleClick={openReport} onKeyDown={event => {
              if (event.target !== event.currentTarget || event.repeat || event.ctrlKey || event.metaKey || event.shiftKey || event.altKey || event.nativeEvent.isComposing) return
              if (event.key === 'Delete' || event.key === 'Backspace') {
                event.preventDefault()
                onRemoveReport()
              } else if (event.key === 'Enter') openReport()
            }}>
            {handle(reportNodeId)}
            <span className="drama-report-emblem" aria-hidden="true"><IconBooks size={23} stroke={1.65} /></span>
            <strong>{doc.library.title}</strong>
            <div className="drama-report-meta"><span>全剧总表</span><small>{doc.library.scenes.length} 场 · 已选图 {ready} / {active.length}</small></div>
            <button className="drama-report-open" type="button" onClick={openReport} title="打开全屏总表" aria-label="打开全屏总表">
              <span>打开全屏总表</span><IconArrowUpRight size={15} aria-hidden="true" />
            </button>
            <button type="button" className="drama-remove-report" aria-label="删除总表节点" title="删除总表节点，保留资产和总表内容"
              onClick={onRemoveReport} onDoubleClick={event => event.stopPropagation()}><IconTrash size={15} /></button>
          </article>
        )}
        {groups.map(group => {
          const heading = layout.headings.find(item => item.category === group.category)
          const headingId = heading ? 'drama-group-' + heading.category : undefined
          return <div key={group.category ?? 'filtered'} role={heading ? 'group' : undefined} aria-labelledby={headingId}>
            {heading && <h2 className="drama-category-heading" id={headingId} data-category={heading.category}
              style={{ left: heading.x, top: heading.y, width: heading.width }}>
              {categoryNames[heading.category]}<span className="drama-category-count">{heading.count}</span>
            </h2>}
            {group.clusters.map(cluster => cluster.group
              ? <div key={cluster.group.id} className="drama-scene-group" role="group" aria-label={cluster.group.name + ' · 场景版本'}>
                  {cluster.cards.map(renderCard)}
                </div>
              : renderCard(cluster.cards[0]))}
          </div>
        })}
        {!ids.length && <div className="drama-board-empty"><p role="status">{filtered ? '没有符合筛选条件的资产' : '还没有资产'}</p>
          {filtered && <button onClick={onClearFilters}>清除筛选</button>}
        </div>}
      </div>
      <div className="drama-view-controls" role="group" aria-label="资产画布视图" data-board-controls="true">
        <button type="button" aria-label="缩小画布" title="缩小画布" onClick={() => viewport.zoomAt(1 / 1.24)}>−</button>
        <button type="button" aria-label="重置画布视图" title="回到起始视图（Ctrl+0）" onClick={viewport.reset}><span ref={viewport.percentage}>100%</span></button>
        <button type="button" aria-label="放大画布" title="放大画布" onClick={() => viewport.zoomAt(1.24)}>+</button>
      </div>
    </div>
  )
}
