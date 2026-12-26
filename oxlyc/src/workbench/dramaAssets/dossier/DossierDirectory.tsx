import { IconPlus } from '@tabler/icons-react'
import { useEffect, useMemo, useRef, useState } from 'react'
import { DesignSearchInput } from '../../../design/searchInput'
import type { LibraryDocument } from '../librarySession'
import type { DramaAssetCategory } from '../model'
import {
  dossierCategories, dossierFilter, dossierFocus, dossierNames, matchDossierVersions,
  type DossierCatalog, type DossierItem,
} from './dossierCatalog'
import { DossierThumb } from './DossierThumb'

type DirectoryProps = {
  doc: LibraryDocument
  catalog: DossierCatalog
  current: DossierItem
  onSelect: (id: string, focus?: ReturnType<typeof dossierFocus>) => void
  onAdd: () => void
}

function DirectorySearch({ doc, catalog, current, onSelect }: DirectoryProps) {
  const entries = catalog.categories[current.entry.category]
  const [query, setQuery] = useState('')
  const [filter, setFilter] = useState('')
  const filters = useMemo(() => dossierFilter(entries, catalog.scenes), [entries, catalog.scenes])
  const value = filters.options.some(([id]) => id === filter) ? filter : ''
  const rows = useMemo(() => entries.flatMap(entry => {
    const versions = matchDossierVersions(entry, filters.name, value, query)
    if (!versions.length) return []
    const version = versions.includes(current.version) ? current.version : versions[0]
    return [{ entry, version }]
  }), [entries, current.version, filters.name, value, query])
  const selectedId = current.version.asset.id
  const visible = rows.some(({ version }) => version.asset.id === selectedId)
  const previous = useRef(selectedId)
  const list = useRef<HTMLDivElement>(null)
  const active = useRef<HTMLButtonElement>(null)
  function clear() {
    setQuery('')
    setFilter('')
  }
  function choose(id: string) {
    const target = catalog.byAsset.get(id)
    if (target) onSelect(id, dossierFocus(target.version, query, filters.name === '场次' ? value : ''))
  }
  useEffect(() => {
    // Keep the editor intact while typing. A jump from the relationship strip or
    // a newly created version must reveal its own card, even with filters active.
    if (previous.current !== selectedId && !visible) clear()
    previous.current = selectedId
  }, [selectedId, visible])
  useEffect(() => {
    if (!list.current || !active.current) return
    const rail = list.current.getBoundingClientRect()
    const row = active.current.getBoundingClientRect()
    if (row.top < rail.top) list.current.scrollTop += row.top - rail.top
    else if (row.bottom > rail.bottom) list.current.scrollTop += row.bottom - rail.bottom
  }, [selectedId, visible])
  const count = entries.reduce((n, entry) => n + entry.versions.length, 0)
  return <>
    <DesignSearchInput className="dd-search" size="md" placeholder="搜名称、状态或场号" value={query} onChange={setQuery} />
    {filters.options.length > 0 && <select aria-label={'筛选' + filters.name} value={value}
      onChange={e => setFilter(e.currentTarget.value)}>
      <option value="">全部{filters.name}</option>
      {filters.options.map(([id, name]) => <option key={id} value={id}>{name}</option>)}
    </select>}
    {rows.length ? <>
      <select className="dd-compact" value={visible && !query ? selectedId : ''} aria-label="选择资产"
        onChange={event => choose(event.currentTarget.value)}>
        {(!visible || query) && <option value="" disabled>选择资产（{rows.length}）</option>}
        {rows.map(({ entry, version }) => <option key={entry.id} value={version.asset.id}>
          {entry.name}{entry.versions.length > 1 && ' · ' + version.label}
        </option>)}
      </select>
      <div className="dd-rail" ref={list}>
        {rows.map(({ entry, version }) => {
          const activeRow = version === current.version
          const role = entry.role
          const subtitle = (query.trim() && version.label !== entry.name && version.label !== '基础造型' && version.label)
            || role?.faction || role?.occupation || role?.type || version.stage
            || (version.label !== entry.name && version.label !== '基础造型' && version.label)
            || (entry.scenes.length > 0 ? '场次 ' + entry.scenes[0] : '未绑定场次')
          return <button key={entry.id} type="button" className="dd-row" aria-pressed={activeRow}
            ref={activeRow ? active : undefined} onClick={() => choose(version.asset.id)}
            title={entry.name + ' · ' + subtitle}>
            <DossierThumb doc={doc} asset={version.asset} />
            <span><strong>{entry.name}</strong><small>{subtitle}</small></span>
            {entry.versions.length > 1 && <small className="dd-count">{entry.versions.length} 版</small>}
          </button>
        })}
      </div>
    </> : <div className="dd-no-match">未找到匹配资产<button type="button" onClick={clear}>清除筛选</button></div>}
    <div className="dd-total">
      {query.trim() || value ? '匹配 ' + rows.length + ' / ' + entries.length + ' 项' : '共 ' + entries.length + ' 项'}
      {count > entries.length && '　·　' + count + ' 个版本'}
    </div>
  </>
}

export function DossierDirectory(props: DirectoryProps) {
  const { catalog, current, onSelect } = props
  const { category } = current.entry
  const last = useRef(new Map<DramaAssetCategory, string>())
  function switchTo(next: DramaAssetCategory) {
    if (category === next) return
    last.current.set(category, current.version.asset.id)
    const saved = catalog.byAsset.get(last.current.get(next) ?? '')
    const version = saved?.entry.category === next ? saved.version : catalog.categories[next][0]?.versions[0]
    if (version) onSelect(version.asset.id)
  }
  return <aside className="dd-side" aria-label="资产目录">
    <div className="dd-types">
      {dossierCategories.map(key => {
        const count = catalog.categories[key].length
        return <button type="button" key={key} onClick={() => switchTo(key)}
          aria-pressed={category === key} disabled={!count}>
          {dossierNames[key]} <small>{count}</small>
        </button>
      })}
    </div>
    <DirectorySearch key={category} {...props} />
    <button type="button" className="dd-create" onClick={() => props.onAdd()}>
      <IconPlus size={16} aria-hidden />手动添加资产
    </button>
  </aside>
}
