import { assetText } from './assetText'
import { isProductionAsset } from '../../../electron/shared/drama/productionRules'
import React from 'react'
import {
  IconArrowUpRight, IconBooks, IconBox, IconBuildingSkyscraper, IconEyeOff, IconFileImport, IconFileText, IconLayoutGrid, IconPlus, IconUser,
} from '@tabler/icons-react'
import { assetNeedsWriting, type DramaAsset, type DramaAssetCategory } from './model'
import type { CharacterGroup } from './characterLooks'
import { categoryNames, type LibraryDocument } from './librarySession'
import { useHoverMediaPreview } from '../../media/useHoverMediaPreview'
import { resolveDramaImagePreview, type DramaImagePreview } from './dramaImagePreview'
import { dramaCardImage, dramaReservedAssetNames, namedDramaImages } from '../../../electron/shared/drama/imageVersions'
import { boardAssetStatus, boardStatusNames } from './assetBoardSearch'
import { CardImagePrompt, type CardImageTarget } from './CardImagePrompt'
import { PendingWritingContext } from './usePendingWriting'
import { AssetPromptReader } from './AssetPromptReader'
import type { VersionPrompt } from './generationWriting'
import type { SceneVariant, SceneVariantGroup } from './sceneVariants'
import './assetWritingSelection.css'

const categoryIcons = { all: IconLayoutGrid, character: IconUser, scene: IconBuildingSkyscraper, prop: IconBox }
const previewLabels = {
  provisional: '暂用图', selected: '定稿图', turnaround: '正式三视图', candidate: '候选图', empty: '暂无图片',
} as const

function versionCount(count: number) {
  return assetText(count === 1 ? '1 版' : '{0} 版', count)
}

function sceneSummary(scenes: readonly string[]) {
  if (!scenes.length) return assetText('仅作参考')
  if (scenes.length === 1) return assetText('场次 {0}', scenes[0])
  if (scenes.length === 2) return assetText('场次 {0}、{1}', scenes[0], scenes[1])
  return assetText('场次 {0}、{1} 等 {2} 场', scenes[0], scenes[1], scenes.length)
}

type SceneBoardVersion = { group: SceneVariantGroup; version: SceneVariant }

type BoardCategory = DramaAssetCategory | 'all'
export type AssetWritingSelection = {
  ids: ReadonlySet<string>
  onToggle: (assetId: string) => void
  disabled?: boolean
}

export function AssetCategoryFilters({ category, onCategory, matches, characterGroups, sceneVersions }: {
  category: BoardCategory
  onCategory: (key: BoardCategory) => void
  matches: DramaAsset[]
  characterGroups: CharacterGroup[]
  sceneVersions: ReadonlyMap<string, SceneBoardVersion>
}) {
  const matchingIds = new Set(matches.map(asset => asset.id))
  const characterCount = characterGroups.filter(group => group.looks.some(look => matchingIds.has(look.asset.id))).length
  const outfitCount = matches.filter(asset => asset.category === 'character').length
  const matchingScenes = matches.filter(asset => asset.category === 'scene')
  const locationCount = new Set(matchingScenes.map(a => sceneVersions.get(a.id)?.group.id ?? a.id)).size
  const props = matches.filter(asset => asset.category === 'prop')
  const propCount = new Set(props.map(a => sceneVersions.get(a.id)?.group.id ?? a.id)).size
  return <div className="drama-category-filters" role="group" aria-label={assetText('资产分类')}>
    {(['all', 'character', 'scene', 'prop'] as const).map(key => {
      const Icon = categoryIcons[key]
      const items = key === 'all' ? matches.length : props.length
      const count = key === 'character' ? assetText(characterCount === 1 ? '1 组' : '{0} 组', characterCount)
        + ' · ' + assetText(outfitCount === 1 ? '1 套' : '{0} 套', outfitCount)
        : key === 'scene' ? assetText(locationCount === 1 ? '1 处' : '{0} 处', locationCount) + ' · ' + versionCount(matchingScenes.length)
        : key === 'prop' && propCount < props.length ? assetText(propCount === 1 ? '1 件' : '{0} 件', propCount) + ' · ' + versionCount(props.length)
        : assetText(items === 1 ? '1 项' : '{0} 项', items)
      return <button type="button" key={key} data-category={key} aria-pressed={category === key} onClick={() => onCategory(key)}
        title={key === 'character' ? assetText(characterCount === 1 ? '1 个角色' : '{0} 个角色', characterCount)
          + ' · ' + assetText(outfitCount === 1 ? '1 套造型' : '{0} 套造型', outfitCount)
          : key === 'scene' ? assetText(locationCount === 1 ? '1 处地点' : '{0} 处地点', locationCount)
          + ' · ' + assetText(matchingScenes.length === 1 ? '1 个场景版本' : '{0} 个场景版本', matchingScenes.length) : undefined}>
        <Icon size={19} stroke={1.7} aria-hidden="true" />
        <span>{key === 'all' ? assetText('全部') : assetText(categoryNames[key])}</span>
        <small>{count}</small>
      </button>
    })}
  </div>
}

export function EmptyAssetBoard({ category, query, filtered, showActions, onClearFilters, onAnalyze, onImport, onAdd }: {
  category: BoardCategory
  query: string
  filtered: boolean
  showActions: boolean
  onClearFilters: () => void
  onAnalyze: () => void
  onImport: () => void
  onAdd: () => void
}) {
  return <section className="drama-asset-list drama-start" aria-label={assetText('资产档案')} tabIndex={0}>
    <div className="drama-start-inner">
      <div className="drama-start-art" aria-hidden="true">
        <span data-category="scene"><IconBuildingSkyscraper /></span>
        <span data-category="character"><IconUser /></span>
        <span data-category="prop"><IconBox /></span>
      </div>
      <h2 aria-live="polite">{query ? assetText('没有符合筛选条件的资产') : category === 'all' ? assetText('建立全剧资产库') : assetText('暂无已入库的') + assetText(categoryNames[category])}</h2>
      <p>{assetText('可以手动添加角色、场景和道具，也可以从剧本中提取。')}</p>
      {showActions && <div className="drama-start-actions">
        {filtered && <button type="button" onClick={onClearFilters}>{assetText('清除筛选')}</button>}
        <button className="primary" type="button" onClick={onAnalyze}><IconFileText size={17} aria-hidden="true" />{assetText('分析剧本')}</button>
        <button type="button" onClick={onAdd}><IconPlus size={17} aria-hidden="true" />{assetText('添加资产')}</button>
        <button type="button" onClick={onImport}><IconFileImport size={17} aria-hidden="true" />{assetText('导入已有工作稿')}</button>
      </div>}
    </div>
  </section>
}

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

function CardScenes({ scenes, onScene }: { scenes: string[]; onScene: (scene: string) => void }) {
  const [expanded, setExpanded] = React.useState(false)
  if (!scenes.length) return <small>{assetText('仅作参考')}</small>
  return <>
    <span className="drama-tags-label">{assetText('场次')}</span>
    {(expanded ? scenes : scenes.slice(0, 4)).map(scene => (
      <button type="button" key={scene} onClick={() => onScene(scene)} title={assetText('在总表查看 ') + scene}>{scene}</button>
    ))}
    {scenes.length > 4 && <button type="button" aria-expanded={expanded} onClick={() => setExpanded(!expanded)}
      title={expanded ? assetText('收起') : assetText('查看所有出现场次')}>
      {expanded ? assetText('收起') : '+' + (scenes.length - 4)}
    </button>}
  </>
}

export function AssetBoard({
  doc, visible, sceneVersions, filtered, grouped, viewKey, selected, onSelect, onInspect, onPreview, onScene, openReport, onRemoveReport, onClearFilters, onUsePrompt,
  writingSelection, batchSelection, onOpenDetail, scrollMemory,
}: {
  doc: LibraryDocument
  visible: DramaAsset[]
  sceneVersions: ReadonlyMap<string, SceneBoardVersion>
  filtered: boolean
  grouped: boolean
  viewKey?: string
  scrollMemory?: { current: { viewKey?: string; top: number } | null }
  selected: string
  writingSelection?: AssetWritingSelection
  batchSelection?: AssetWritingSelection
  onOpenDetail?: (id: string) => void
  onSelect?: (id: string) => void
  onInspect: (id: string) => void
  onUsePrompt?: (prompt: VersionPrompt) => void
  onPreview: (preview: DramaImagePreview) => void
  onScene: (scene: string) => void
  openReport: () => void
  onRemoveReport: () => void
  onClearFilters: () => void
}) {
  const list = React.useRef<HTMLDivElement | null>(null)
  const selection = writingSelection ?? batchSelection
  const openDetail = onOpenDetail ?? onInspect
  const [reader, setReader] = React.useState<CardImageTarget>()
  const previewRef = useHoverMediaPreview<HTMLDivElement>(writingSelection ? null : target => resolveDramaImagePreview(target, onPreview))
  const listRef = React.useCallback((element: HTMLDivElement | null) => {
    list.current = element
    previewRef(element)
  }, [previewRef])
  React.useLayoutEffect(() => {
    const element = list.current
    if (!element) return
    const saved = scrollMemory?.current
    element.scrollTop = saved && saved.viewKey === viewKey ? saved.top : 0
  }, [scrollMemory, viewKey])
  // The filters disappear before unmount cleanup, increasing the viewport and
  // clamping scrollTop near the bottom. Capture the position while still visible.
  const rememberScroll = (event: React.SyntheticEvent<HTMLDivElement>) => {
    if (scrollMemory) scrollMemory.current = { viewKey, top: event.currentTarget.scrollTop }
  }
  const showReport = !selection && !filtered && !doc.reportNodeRemoved
  const sections = React.useMemo(() => {
    const groups = grouped
      ? (['character', 'scene', 'prop'] as const).map(category => ({ category, cards: visible.filter(a => a.category === category) }))
      : [{ category: null, cards: visible }]
    return groups.filter(group => group.cards.length).map(({ category, cards }) => ({
      category, count: cards.length, clusters: boardClusters(cards, sceneVersions),
    }))
  }, [grouped, visible, sceneVersions])
  const { review } = React.useContext(PendingWritingContext)
  const pending = React.useMemo(() => new Set(review?.changed.map(c => c.asset.id)), [review])
  const [readCard, setReadCard] = React.useState<string>()
  const reading = readCard && doc.library.assets.find(item => item.id === readCard && !item.archived)
  const active = doc.library.assets.filter(isProductionAsset)
  const reservedNames = React.useMemo(() => dramaReservedAssetNames(doc.library.assets), [doc.library.assets])
  const ready = active.filter(a => doc.generation[a.id]?.selected?.url).length
  const renderCard = (asset: DramaAsset) => {
    const record = doc.generation[asset.id]
    const { image, role: preview } = dramaCardImage(record)
    const sceneVersion = sceneVersions.get(asset.id)
    const scenes = sceneVersion?.version.sceneIds ?? [...new Set(asset.usages.map(u => u.sceneId))]
    const displayName = sceneVersion ? sceneVersion.group.name + ' · ' + sceneVersion.version.label : asset.name
    const CategoryIcon = categoryIcons[asset.category]
    const suffix = asset.variant && ['（' + asset.variant + '）', '(' + asset.variant + ')'].find(ending => asset.name.endsWith(ending))
    const variant = asset.variant && !asset.name.includes(asset.variant) ? asset.variant : ''
    const name = sceneVersion ? sceneVersion.version.label : suffix
      ? <>{asset.name.slice(0, -suffix.length)}<span className="drama-variant">{suffix}</span></>
      : asset.name
    const art = (alt: string) => image ? <img src={image.url} alt={alt} loading="lazy" draggable={false} />
      : <CategoryIcon size={24} stroke={1.5} aria-hidden="true" />
    const choiceName = !sceneVersion && variant ? displayName + ' · ' + variant : displayName
    const status = boardAssetStatus(asset, record, preview)
    const imageName = preview === 'candidate' ? namedDramaImages(asset.name, record, reservedNames).find(version => version.image === image)?.name : displayName
    const imageLabel = (imageName || displayName) + ' · ' + assetText(previewLabels[preview])
    if (selection) {
      const missing = assetNeedsWriting(asset)
      const edited = !!writingSelection && asset.prompt !== asset.sourcePrompt
      const state = missing ? assetText('缺词') : assetText('已有提示词')
      const imageState = !writingSelection && assetText(boardStatusNames[status])
      const sceneText = sceneSummary(scenes)
      return <label key={asset.id} id={'drama-card-' + asset.id} className="drama-card drama-writing-target"
        data-category={asset.category} data-scene-group={sceneVersion?.group.id}>
        <span className="drama-card-summary">
          <span className="drama-art" data-has-image={!!image}
            data-drama-preview-src={writingSelection ? undefined : image?.url}
            data-drama-preview-label={writingSelection || !image ? undefined : imageLabel}
            data-drama-preview-asset={writingSelection || !image ? undefined : asset.id}>{art('')}</span>
          <span className="drama-card-title">
            {sceneVersion && <span className="drama-scene-family" title={sceneVersion.group.name}>{sceneVersion.group.name}</span>}
            <span className="drama-name" title={displayName}>{name}</span>
            {!sceneVersion && variant && <span className="drama-variant" title={variant}>{variant}</span>}
            <small className="drama-writing-scenes" title={sceneText}>{sceneText}</small>
          </span>
        </span>
        <span className="drama-writing-choice">
          <span data-missing={missing}>{state}</span>
          {edited && <span className="drama-writing-edited">{assetText('曾编辑')}</span>}
          {imageState && <span className="drama-card-status" data-status={status}>{imageState}</span>}
          <input type="checkbox" aria-label={choiceName} aria-description={[state, imageState, edited && assetText('曾编辑'), sceneText].filter(Boolean).join(assetText('，'))}
            checked={selection.ids.has(asset.id)} disabled={selection.disabled}
            onChange={() => selection.onToggle(asset.id)}
            onKeyDown={event => {
              if (event.key !== 'Enter' || event.nativeEvent.isComposing) return
              event.preventDefault()
              if (!event.repeat) event.currentTarget.click()
            }} />
        </span>
      </label>
    }
    const key = image?.mediaKey
    const hasPrompt = key && (record?.writingByImage?.[key]?.prompt?.trim() || record?.editedPrompts?.[key]?.prompt?.trim())
    return (
      <article key={asset.id} id={'drama-card-' + asset.id} tabIndex={onOpenDetail ? undefined : 0}
        data-open-detail={!!onOpenDetail || undefined}
        aria-label={displayName} data-scene-group={sceneVersion?.group.id}
        data-drama-preview-src={image?.url} data-drama-preview-label={image ? imageLabel : undefined} data-drama-preview-asset={asset.id}
        data-category={asset.category} data-preview={preview} data-status={status}
        className={'drama-card' + (selected === asset.id ? ' is-selected' : '')}
        onClick={event => {
          if ((event.target as Element).closest('button')) return
          if (onOpenDetail) { onOpenDetail(asset.id); return }
          event.currentTarget.focus({ preventScroll: true })
          onSelect?.(asset.id)
        }}
        onKeyDown={event => {
          if (event.target === event.currentTarget && event.key === 'Enter') { event.preventDefault(); openDetail(asset.id) }
        }}
        onDoubleClick={onOpenDetail ? undefined : event => { if (!(event.target as Element).closest('button')) onInspect(asset.id) }}>
        <div className="drama-card-summary">
          {onOpenDetail ? <span className="drama-art" data-preview={preview} data-has-image={!!image} title={assetText('查看资产详情')}>
            {art(imageLabel)}
          </span> : <button type="button" className="drama-art" data-preview={preview} data-has-image={!!image} onClick={() => onInspect(asset.id)}
            aria-label={assetText('查看 ') + displayName} title={preview === 'candidate' ? assetText('查看候选图') : assetText('查看资产详情')}>
            {art(imageLabel)}
          </button>}
          <div className="drama-card-title">
            {sceneVersion && <div className="drama-scene-family">
              <span title={sceneVersion.group.name}>{sceneVersion.group.name}</span><small>
                {assetText(sceneVersion.group.versions.length === 1 ? '全剧 1 版' : '全剧 {0} 版', sceneVersion.group.versions.length)}
              </small>
            </div>}
            <button type="button" className="drama-name" title={displayName} aria-label={onOpenDetail ? assetText('查看 ') + choiceName : undefined}
              onClick={() => openDetail(asset.id)}>{name}</button>
            {!sceneVersion && variant && <span className="drama-variant" title={variant}>{variant}</span>}
            <small className="drama-card-status" data-status={status}>{assetText(boardStatusNames[status])}</small>
          </div>
        </div>
        {sceneVersion?.version.evidence.length ? <ul className="drama-scene-evidence" aria-label={assetText('可见差异')}>
          {sceneVersion.version.evidence.map(({ kind, text }) => <li key={kind} title={text}>
            <small>{kind}</small><span>{text}</span>
          </li>)}
        </ul> : null}
        <div className="drama-tags">
          <CardScenes scenes={scenes} onScene={onScene} />
          {(pending.has(asset.id) || asset.prompt.trim() || asset.sourcePrompt.trim() || doc.preparedImageWriting?.[asset.id] ||
            Object.keys(doc.preparedImageWritingBySkill?.[asset.id] ?? {}).length > 0) && <button type="button" className="drama-card-read"
              aria-label={(pending.has(asset.id) ? assetText('候选提示词 · ') : assetText('资产提示词 · ')) + displayName} onClick={() => { onSelect?.(asset.id); setReadCard(asset.id) }}>
              <IconFileText size={14} aria-hidden />{pending.has(asset.id) ? assetText('候选提示词') : hasPrompt ? assetText('资产提示词') : assetText('提示词')}</button>}
          {hasPrompt && key && <button type="button" className="drama-card-read" aria-label={assetText('查看 ') + displayName + assetText(' 的图片提示词')}
            onClick={() => {
              onSelect?.(asset.id)
              setReader({ assetId: asset.id, mediaKey: key, name: displayName })
            }}><IconFileText size={14} aria-hidden="true" />{assetText('图片提示词')}</button>}
        </div>
      </article>
    )
  }
  return (
    <div ref={listRef} className="drama-asset-list" role="region" aria-label={assetText('资产总览')} tabIndex={0}
      onScroll={rememberScroll} onClickCapture={rememberScroll} onKeyDownCapture={rememberScroll}>
      {!selection && reading && <AssetPromptReader doc={doc} asset={reading} close={() => setReadCard(undefined)} />}
      {!selection && reader && <CardImagePrompt target={reader} doc={doc} close={() => setReader(undefined)} onUsePrompt={onUsePrompt} />}
      {showReport && <article className="drama-report-card" tabIndex={0} aria-label={assetText('全剧总表')}
        onDoubleClick={event => { if (!(event.target as Element).closest('button')) openReport() }}
        onKeyDown={event => {
          if (event.target !== event.currentTarget || event.repeat || event.ctrlKey || event.metaKey || event.shiftKey || event.altKey || event.nativeEvent.isComposing) return
          if (event.key === 'Delete' || event.key === 'Backspace') {
            event.preventDefault()
            onRemoveReport()
          } else if (event.key === 'Enter') { event.preventDefault(); openReport() }
        }}>
        <span className="drama-report-emblem" aria-hidden="true"><IconBooks size={24} stroke={1.65} /></span>
        <div className="drama-report-info">
          <strong title={doc.library.title}>{doc.library.title}</strong>
          <div className="drama-report-meta">
            <span>{assetText('全剧总表')}</span><small>
              {assetText(doc.library.scenes.length === 1 ? '1 场 · 已选图' : '{0} 场 · 已选图', doc.library.scenes.length)} {ready} / {active.length}
            </small>
            {active.length > 0 && <progress aria-label={assetText('全剧选图进度')} value={ready} max={active.length} />}
          </div>
        </div>
        <button className="drama-report-open" type="button" onClick={openReport} title={assetText('打开全屏总表')} aria-label={assetText('打开全屏总表')}>
          <span>{assetText('打开全屏总表')}</span><IconArrowUpRight size={15} aria-hidden="true" />
        </button>
        <button type="button" className="drama-remove-report" aria-label={assetText('隐藏总表卡片')} title={assetText('隐藏总表卡片')} onClick={onRemoveReport}>
          <IconEyeOff size={16} aria-hidden="true" />
        </button>
      </article>}
      {sections.map(({ category, count, clusters }) => <section key={category ?? 'filtered'} className="drama-asset-section"
        data-category={category ?? undefined} aria-labelledby={category ? 'drama-group-' + category : undefined}>
        {category && <h2 className="drama-category-heading" data-category={category} id={'drama-group-' + category}>
          {assetText(categoryNames[category])}<span className="drama-category-count">{count}</span>
        </h2>}
        <div className="drama-asset-grid">
          {clusters.map(cluster => cluster.group
            ? <div key={cluster.group.id} className="drama-scene-group" role="group" aria-label={cluster.group.name + (cluster.cards[0]?.category === 'prop' ? assetText(' · 道具状态') : assetText(' · 场景版本'))}>
                {cluster.cards.map(renderCard)}
              </div>
            : renderCard(cluster.cards[0]))}
        </div>
      </section>)}
      {!visible.length && <div className="drama-asset-list-empty">
        <p role="status">{filtered ? assetText('没有符合筛选条件的资产') : assetText('还没有资产')}</p>
        {filtered && <button type="button" onClick={onClearFilters}>{assetText('清除筛选')}</button>}
      </div>}
    </div>
  )
}
