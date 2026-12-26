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
  return <div className="drama-category-filters" role="group" aria-label="资产分类">
    {(['all', 'character', 'scene', 'prop'] as const).map(key => {
      const Icon = categoryIcons[key]
      const count = key === 'character' ? `${characterCount} 组 · ${outfitCount} 套`
        : key === 'scene' ? `${locationCount} 处 · ${matchingScenes.length} 版`
        : key === 'prop' && propCount < props.length ? `${propCount} 件 · ${props.length} 版`
        : (key === 'all' ? matches.length : matches.filter(asset => asset.category === key).length) + ' 项'
      return <button type="button" key={key} data-category={key} aria-pressed={category === key} onClick={() => onCategory(key)}
        title={key === 'character' ? characterCount + ' 个角色 · ' + outfitCount + ' 套造型'
          : key === 'scene' ? locationCount + ' 处地点 · ' + matchingScenes.length + ' 个场景版本' : undefined}>
        <Icon size={19} stroke={1.7} aria-hidden="true" />
        <span>{key === 'all' ? '全部' : categoryNames[key]}</span>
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
  return <section className="drama-asset-list drama-start" aria-label="资产列表" tabIndex={0}>
    <div className="drama-start-inner">
      <div className="drama-start-art" aria-hidden="true">
        <span data-category="scene"><IconBuildingSkyscraper /></span>
        <span data-category="character"><IconUser /></span>
        <span data-category="prop"><IconBox /></span>
      </div>
      <h2 aria-live="polite">{query ? '没有符合筛选条件的资产' : category === 'all' ? '建立全剧资产库' : '暂无已入库的' + categoryNames[category]}</h2>
      <p>可以手动添加角色、场景和道具，也可以从剧本中提取。</p>
      {showActions && <div className="drama-start-actions">
        {filtered && <button type="button" onClick={onClearFilters}>清除筛选</button>}
        <button className="primary" type="button" onClick={onAnalyze}><IconFileText size={17} aria-hidden="true" />分析剧本</button>
        <button type="button" onClick={onAdd}><IconPlus size={17} aria-hidden="true" />添加资产</button>
        <button type="button" onClick={onImport}><IconFileImport size={17} aria-hidden="true" />导入已有工作稿</button>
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

export function AssetBoard({
  doc, visible, sceneVersions, filtered, grouped, viewKey, selected, onSelect, onInspect, onPreview, onScene, openReport, onRemoveReport, onClearFilters, onUsePrompt,
  writingSelection,
}: {
  doc: LibraryDocument
  visible: DramaAsset[]
  sceneVersions: ReadonlyMap<string, SceneBoardVersion>
  filtered: boolean
  grouped: boolean
  viewKey?: string
  selected: string
  writingSelection?: AssetWritingSelection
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
  const [reader, setReader] = React.useState<CardImageTarget>()
  const previewRef = useHoverMediaPreview<HTMLDivElement>(writingSelection ? null : target => resolveDramaImagePreview(target, onPreview))
  const listRef = React.useCallback((element: HTMLDivElement | null) => {
    list.current = element
    previewRef(element)
  }, [previewRef])
  React.useLayoutEffect(() => {
    if (list.current) list.current.scrollTop = 0
  }, [viewKey])
  const showReport = !writingSelection && !filtered && !doc.reportNodeRemoved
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
    const { image, role: preview, label } = dramaCardImage(record)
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
    if (writingSelection) {
      const choiceName = !sceneVersion && variant ? displayName + ' · ' + variant : displayName
      const missing = assetNeedsWriting(asset)
      const edited = asset.prompt !== asset.sourcePrompt
      const state = missing ? '缺词' : '已有提示词'
      const sceneText = scenes.length ? '场次 ' + scenes.slice(0, 2).join('、') + (scenes.length > 2 ? ' 等 ' + scenes.length + ' 场' : '') : '仅作参考'
      return <label key={asset.id} id={'drama-card-' + asset.id} className="drama-card drama-writing-target"
        data-category={asset.category} data-scene-group={sceneVersion?.group.id}>
        <span className="drama-card-summary">
          <span className="drama-art" data-has-image={!!image}>{art('')}</span>
          <span className="drama-card-title">
            {sceneVersion && <span className="drama-scene-family">{sceneVersion.group.name}</span>}
            <span className="drama-name">{name}</span>
            {!sceneVersion && variant && <span className="drama-variant">{variant}</span>}
            <small className="drama-writing-scenes">{sceneText}</small>
          </span>
        </span>
        <span className="drama-writing-choice">
          <span data-missing={missing}>{state}</span>
          {edited && <span className="drama-writing-edited">曾编辑</span>}
          <input type="checkbox" aria-label={choiceName} aria-description={[state, edited && '曾编辑', sceneText].filter(Boolean).join('，')}
            checked={writingSelection.ids.has(asset.id)} disabled={writingSelection.disabled}
            onChange={() => writingSelection.onToggle(asset.id)}
            onKeyDown={event => {
              if (event.key !== 'Enter' || event.nativeEvent.isComposing) return
              event.preventDefault()
              if (!event.repeat) event.currentTarget.click()
            }} />
        </span>
      </label>
    }
    const imageName = preview === 'candidate' ? namedDramaImages(asset.name, record, reservedNames).find(version => version.image === image)?.name : displayName
    const imageLabel = (imageName || displayName) + ' · ' + label
    const key = image?.mediaKey
    const hasPrompt = key && (record?.writingByImage?.[key]?.prompt?.trim() || record?.editedPrompts?.[key]?.prompt?.trim())
    const status = boardAssetStatus(asset, record, preview)
    return (
      <article key={asset.id} id={'drama-card-' + asset.id} tabIndex={0}
        aria-label={displayName} data-scene-group={sceneVersion?.group.id}
        data-drama-preview-src={image?.url} data-drama-preview-label={image ? imageLabel : undefined} data-drama-preview-asset={asset.id}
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
        onDoubleClick={event => { if (!(event.target as Element).closest('button')) onInspect(asset.id) }}>
        <div className="drama-card-summary">
          <button type="button" className="drama-art" data-preview={preview} data-has-image={!!image} onClick={() => onInspect(asset.id)}
            aria-label={'查看 ' + displayName} title={preview === 'candidate' ? '查看候选图' : '查看资产详情'}>
            {art(imageLabel)}
          </button>
          <div className="drama-card-title">
            {sceneVersion && <div className="drama-scene-family">
              <span>{sceneVersion.group.name}</span><small>全剧 {sceneVersion.group.versions.length} 版</small>
            </div>}
            <button type="button" className="drama-name" onClick={() => onInspect(asset.id)}>{name}</button>
            {!sceneVersion && variant && <span className="drama-variant">{variant}</span>}
            <small className="drama-card-status" data-status={status}>{boardStatusNames[status]}</small>
          </div>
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
          {(pending.has(asset.id) || asset.prompt.trim() || asset.sourcePrompt.trim() || doc.preparedImageWriting?.[asset.id] ||
            Object.keys(doc.preparedImageWritingBySkill?.[asset.id] ?? {}).length > 0) && <button type="button" className="drama-card-read"
              aria-label={(pending.has(asset.id) ? '候选提示词 · ' : '资产提示词 · ') + displayName} onClick={() => { onSelect?.(asset.id); setReadCard(asset.id) }}>
              <IconFileText size={14} aria-hidden />{pending.has(asset.id) ? '候选提示词' : hasPrompt ? '资产提示词' : '提示词'}</button>}
          {hasPrompt && key && <button type="button" className="drama-card-read" aria-label={'查看 ' + displayName + ' 的图片提示词'}
            onClick={() => {
              onSelect?.(asset.id)
              setReader({ assetId: asset.id, mediaKey: key, name: displayName })
            }}><IconFileText size={14} aria-hidden="true" />图片提示词</button>}
        </div>
      </article>
    )
  }
  return (
    <div ref={listRef} className="drama-asset-list" role="region" aria-label="资产列表" tabIndex={0}>
      {!writingSelection && reading && <AssetPromptReader doc={doc} asset={reading} close={() => setReadCard(undefined)} />}
      {!writingSelection && reader && <CardImagePrompt target={reader} doc={doc} close={() => setReader(undefined)} onUsePrompt={onUsePrompt} />}
      {showReport && <article className="drama-report-card" tabIndex={0} aria-label="全剧总表"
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
          <strong>{doc.library.title}</strong>
          <div className="drama-report-meta">
            <span>全剧总表</span><small>{doc.library.scenes.length} 场 · 已选图 {ready} / {active.length}</small>
            {active.length > 0 && <progress aria-label="全剧选图进度" value={ready} max={active.length} />}
          </div>
        </div>
        <button className="drama-report-open" type="button" onClick={openReport} title="打开全屏总表" aria-label="打开全屏总表">
          <span>打开全屏总表</span><IconArrowUpRight size={15} aria-hidden="true" />
        </button>
        <button type="button" className="drama-remove-report" aria-label="隐藏总表卡片" title="隐藏总表卡片" onClick={onRemoveReport}>
          <IconEyeOff size={16} aria-hidden="true" />
        </button>
      </article>}
      {sections.map(({ category, count, clusters }) => <section key={category ?? 'filtered'} className="drama-asset-section"
        data-category={category ?? undefined} aria-labelledby={category ? 'drama-group-' + category : undefined}>
        {category && <h2 className="drama-category-heading" data-category={category} id={'drama-group-' + category}>
          {categoryNames[category]}<span className="drama-category-count">{count}</span>
        </h2>}
        <div className="drama-asset-grid">
          {clusters.map(cluster => cluster.group
            ? <div key={cluster.group.id} className="drama-scene-group" role="group" aria-label={cluster.group.name + (cluster.cards[0]?.category === 'prop' ? ' · 道具状态' : ' · 场景版本')}>
                {cluster.cards.map(renderCard)}
              </div>
            : renderCard(cluster.cards[0]))}
        </div>
      </section>)}
      {!visible.length && <div className="drama-asset-list-empty">
        <p role="status">{filtered ? '没有符合筛选条件的资产' : '还没有资产'}</p>
        {filtered && <button type="button" onClick={onClearFilters}>清除筛选</button>}
      </div>}
    </div>
  )
}
