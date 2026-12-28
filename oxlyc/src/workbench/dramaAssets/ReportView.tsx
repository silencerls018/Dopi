import { assetText } from './assetText'
import { isProductionAsset } from '../../../electron/shared/drama/productionRules'
import { useEffect, useMemo, useRef, useState } from 'react'
import { wardrobeCardInstruction } from '../../../electron/shared/drama/wardrobeEdit'
import { copyTextToClipboard } from '../../utils/copyTextToClipboard'
import type { LibraryDocument } from './librarySession'
import type { DramaAsset, DramaAssetCategory } from './model'
import { categoryLabels, categoryOrder, getReportImage, getReportRows, type DramaReportRow } from './reportExport'
import { DramaPreviewImage } from './DramaPreviewImage'
import { sceneLabel } from './manualSceneChoice'
import './ReportView.css'

type Props = {
  doc: LibraryDocument
  sceneId: string
  sceneJump?: number
  onScene: (id: string) => void
  onSupplement?: (id: string) => void
  onFilterScene?: (id: string) => void
  onProduceScene?: (id: string) => void
  onLocate: (id: string) => void
  close: () => void
  onExport: () => void
}

function Prompt({ label, value }: { label: string; value: string }) {
  const [status, setStatus] = useState('')
  return <details className="dr-report-prompt" onToggle={() => setStatus('')}>
    <summary>{label}</summary><p>{value}</p>
    <button type="button" onClick={async event => {
      const copied = await copyTextToClipboard(value, event.currentTarget.ownerDocument)
      setStatus(copied ? assetText('已复制') : assetText('请选中上方文字后复制'))
    }}>{assetText('复制')}{label}</button> <small role="status">{status}</small>
  </details>
}

export function ReportView({ doc, sceneId, sceneJump, onScene, onFilterScene, onProduceScene, onSupplement, onLocate, close, onExport }: Props) {
  const [tab, setTab] = useState<'assets' | 'people' | 'scenes'>(sceneId ? 'scenes' : 'assets')
  const [category, setCategory] = useState<DramaAssetCategory | ''>('')
  const [role, setRole] = useState('')
  const [query, setQuery] = useState('')
  const [target, setTarget] = useState('')
  const scroll = useRef<HTMLDivElement>(null)
  const assets = useMemo(() => doc.library.assets.filter(isProductionAsset), [doc.library.assets])
  const rows = useMemo(() => getReportRows(doc), [doc])
  const roles = useMemo(() => new Map(rows.filter(r => r.roleKey).map(r => [r.roleKey, r.roleName])), [rows])
  const selected = assets.filter(a => getReportImage(doc, a.id)).length
  const q = query.trim().toLocaleLowerCase()
  const matches = (...parts: string[]) => parts.some(p => p.toLocaleLowerCase().includes(q))
  const assetMatches = (a: DramaAsset) => matches(a.name, a.canonicalName, a.prompt, a.subject, a.variant, a.scope,
    ...a.dependencies.flatMap(d => [d.sourceName, d.editPrompt]), ...a.usages.flatMap(u => [u.sceneId, u.sceneName, u.fragment, u.roleName, u.fit, u.state]))
  useEffect(() => {
    if (sceneId) { setTab('scenes'); setQuery('') }
  }, [sceneId, sceneJump])
  useEffect(() => {
    scroll.current?.scrollTo({ top: 0 })
  }, [tab, category, role, sceneId])
  useEffect(() => {
    if (!target) return
    const node = scroll.current?.querySelector<HTMLElement>('[data-asset-id="' + CSS.escape(target) + '"]')
    if (node) { node.focus(); node.scrollIntoView({ block: 'nearest' }); setTarget('') }
  }, [target])
  function toAsset(a: DramaAsset) {
    setTab('assets'); setCategory(a.category); setQuery(''); setTarget(a.id)
  }
  function toScene(id: string) {
    setTab('scenes'); setQuery(''); onScene(id)
  }
  function card(a: DramaAsset) {
    const wardrobe = wardrobeCardInstruction(a)
    const image = getReportImage(doc, a.id)
    const scenes = [...new Set(a.usages.map(u => u.sceneId))]
    return <article tabIndex={-1} data-asset-id={a.id} className="dr-report-card" key={a.id}>
      {image && <DramaPreviewImage src={image} label={a.name} assetId={a.id}>
        <img loading="lazy" src={image} alt={a.name} className="dr-report-photo" />
      </DramaPreviewImage>}
      <div className="dr-report-card-title"><h4>{a.name}</h4><button type="button" onClick={() => onLocate(a.id)}>{assetText('定位资产')}</button></div>
      {a.name !== a.canonicalName && <p className="dr-report-muted">{a.canonicalName}</p>}
      <div className="dr-report-chips">{scenes.length ? <>
        <span>{assetText('使用场次')}</span>{scenes.map(id => <button type="button" key={id} onClick={() => toScene(id)}>{id}</button>)}
      </> : <span>{assetText('仅作参考')}</span>}</div>
      {a.dependencies.map(d => {
        const source = assets.find(item => item.id === d.sourceId)
        return <div className="dr-report-ref" key={d.sourceName}>{assetText('参考底图 ·')} {source
          ? <button type="button" onClick={() => toAsset(source)}>{source.name}</button> : <span>{d.sourceName}{assetText('（待绑定）')}</span>}
          {wardrobe === undefined && <Prompt label={assetText('编辑指令')} value={d.editPrompt} />}</div>
      })}
      <Prompt label={wardrobe !== undefined ? assetText('换装指令') : assetText('提示词')} value={wardrobe ?? a.prompt} />
      {a.states?.map((s, i) => <p className="dr-report-muted" key={i}>{s.label} · {s.scenes.join('、')}</p>)}
    </article>
  }
  function record(r: DramaReportRow, index: number) {
    return <article key={index} className="dr-report-row">
      <header>{tab === 'people' ? <button type="button" onClick={() => toScene(r.sceneId)}>{sceneLabel({ id: r.sceneId, name: r.sceneName })}</button> :
        r.roleKey ? <button type="button" onClick={() => { setTab('people'); setRole(r.roleKey); setQuery('') }}>{r.roleName}</button> : <strong>{assetText('场次公共资产')}</strong>}
        {r.fragment && <span>{r.fragment}</span>}
      </header>
      {r.fit && <p><span>{assetText('服装')}</span>{r.fit}</p>}{r.state && <p><span>{assetText('外观变化')}</span>{r.state}</p>}
      <div className="dr-report-chips">{r.assets.map(a => {
        if (!isProductionAsset(a)) return <span key={a.id}>{a.canonicalName}（{a.propProduction?.decision === 'integrated' ? assetText('随场景／造型制作') : assetText('待确认')}）</span>
        const img = getReportImage(doc, a.id)
        return <button type="button" key={a.id} onClick={() => toAsset(a)} data-drama-preview-src={img || undefined} data-drama-preview-label={a.name} data-drama-preview-asset={a.id}>
          {img && <img src={img} alt="" loading="lazy" />}{a.name}
        </button>
      })}</div>
    </article>
  }
  const rowMatches = (r: DramaReportRow) => matches(r.sceneId, r.sceneName, r.fragment, r.roleName, r.fit, r.state) ||
    r.assets.some(a => matches(a.name, a.canonicalName, a.prompt))
  const visibleAssets = assets.filter(a => (!category || category === a.category) && assetMatches(a))
  const visibleRows = rows.filter(rowMatches)
  const visibleScenes = doc.library.scenes.filter(s => (!sceneId || sceneId === s.id) &&
    (matches(s.id, s.name, ...s.fragments) || visibleRows.some(r => r.sceneId === s.id)))
  const visibleRoles = [...roles].filter(([key]) => (!role || key === role) && visibleRows.some(r => r.roleKey === key))
  const empty = tab === 'assets' ? !visibleAssets.length : tab === 'scenes' ? !visibleScenes.length : !visibleRoles.length
  return <section className="dr-report" aria-label={assetText('全剧总表')} onKeyDown={e => {
    if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); close() }
  }}>
    <header className="dr-report-head"><div><h2>{doc.library.title} {assetText('· 全剧总表')}</h2>
      <p>{doc.library.scenes.length} {assetText('场 ·')} {assets.length} {assetText('项资产 · 已选图')} {selected}/{assets.length}</p></div>
      <div className="dr-report-actions"><button type="button" onClick={onExport}>{assetText('导出离线网页')}</button><button type="button" onClick={close}>{assetText('返回资产库')}</button></div>
    </header>
    <nav className="dr-report-tabs" aria-label={assetText('查看方式')}>
      {([['assets', assetText('资产清单')], ['people', assetText('按人查看')], ['scenes', assetText('按场查看')]] as const).map(([mode, label]) =>
        <button type="button" aria-pressed={tab === mode} key={mode} onClick={() => setTab(mode)}>{label}</button>)}
    </nav>
    <div className="dr-report-body"><aside className="dr-report-index">
      <input type="search" value={query} onChange={e => setQuery(e.target.value)} placeholder={assetText('搜索总表')} aria-label={assetText('搜索总表')} />
      {tab === 'assets' && <><button type="button" aria-current={!category} onClick={() => setCategory('')}>{assetText('全部资产')}</button>
        {categoryOrder.map(c => <button type="button" aria-current={category === c} key={c} onClick={() => setCategory(c)}>{assetText(categoryLabels[c])}<span>{assets.filter(a => a.category === c).length}</span></button>)}</>}
      {tab === 'scenes' && <><button type="button" aria-current={!sceneId} onClick={() => toScene('')}>{assetText('全部场次')}</button>
        {doc.library.scenes.map(s => <button type="button" aria-current={s.id === sceneId} key={s.id} onClick={() => toScene(s.id)}>{sceneLabel(s)}</button>)}</>}
      {tab === 'people' && <><button type="button" aria-current={!role} onClick={() => setRole('')}>{assetText('全部角色')}</button>
        {[...roles].map(([key, name]) => <button type="button" aria-current={key === role} key={key} onClick={() => setRole(key)}>{name}</button>)}</>}
    </aside>
    <div ref={scroll} className="dr-report-scroll">
      {!!doc.library.todos?.length && <details className="dr-report-todos"><summary>{assetText('原稿待确认项 ·')} {doc.library.todos.length}</summary><ul>{doc.library.todos.map((note, i) => <li key={i}>{note}</li>)}</ul></details>}
      {tab === 'assets' && categoryOrder.map(c => {
        const items = visibleAssets.filter(a => a.category === c)
        return items.length > 0 && <section className="dr-report-group" key={c}><h3>{assetText(categoryLabels[c])}<small>{items.length}</small></h3><div className="dr-report-grid">{items.map(card)}</div></section>
      })}
      {tab === 'people' && visibleRoles.map(([key, name]) => <section className="dr-report-group" key={key}><h3>{name}</h3>
        {visibleRows.filter(r => r.roleKey === key).map(record)}</section>)}
      {tab === 'scenes' && visibleScenes.map(s => <section className="dr-report-group" key={s.id}>
        <div className="dr-report-card-title"><h3>{sceneLabel(s)}</h3>
          {onProduceScene && <button type="button" onClick={() => onProduceScene(s.id)}>{assetText('制作本场')}</button>}
          {onSupplement && <button onClick={() => onSupplement(s.id)}>{assetText('补漏')}</button>}
          {onFilterScene && <button type="button" onClick={() => onFilterScene(s.id)}>{assetText('在资产库看本场')}</button>}</div>
        {visibleRows.filter(r => r.sceneId === s.id).map(record)}
        {!rows.some(r => r.sceneId === s.id) && <p className="dr-report-muted">{assetText('本场没有登记可见资产')}</p>}
      </section>)}
      {empty && <p className="dr-report-muted">{assetText('没有符合条件的记录')}</p>}
    </div></div>
  </section>
}
