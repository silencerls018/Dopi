import { assetText } from '../assetText'
import { getUiTextLocale } from '../../../../electron/i18n/uiText'
import { paletteGroupLabel, paletteLabel, palettePackLabel } from './paletteLabels'
import { useLayoutEffect, useRef, useState, useSyncExternalStore } from 'react'
import { createPortal } from 'react-dom'
import { IconArrowBackUp, IconCheck, IconChevronDown, IconChevronRight, IconPalette, IconSearch, IconUpload, IconX } from '@tabler/icons-react'
import {
  cinematicPaletteLicense, cinematicPalettePack, readDramaPalette,
  type DramaPalette, type PaletteEntry, type PalettePack,
} from '../../../../electron/shared/drama/palette'
import { importPalettePack } from './paletteImport'
import { useDramaDocument } from '../dramaPopup'
import { installPack, packChange, paletteMatch, paletteShelf, quickPalettes, selectPack, watchPaletteShelf } from './paletteLibrary'
import './palettePicker.css'
import type { DramaAsset } from '../../../../electron/shared/drama/model'
import type { DramaVisualProfile } from '../../../../electron/shared/drama/visualProfile'

export type PalettePickerProps = {
  profile?: DramaVisualProfile
  asset?: DramaAsset
  value?: DramaPalette
  onChange: (palette: DramaPalette | undefined) => void
  compact?: boolean
  disabled?: boolean
  resetLabel?: string
}
type Offer = { prev?: PalettePack; next: PalettePack }

const colorLine = (p: DramaPalette) => p.colors.map(c => c.hex + ' (' + c.name + ')').join(', ')

function Swatches({ row }: { row: DramaPalette }) {
  return <span className="dp-palette-swatches" aria-hidden>
    {row.colors.map((color, i) => <i key={i} style={{ backgroundColor: color.hex }}
      title={[color.hex, color.name, getUiTextLocale() === 'en' ? '' : color.cn].filter(Boolean).join(' · ')} />)}
  </span>
}

function Tile({ row, large, value, onChange, disabled }: PalettePickerProps & { row: PaletteEntry; large?: boolean }) {
  const checked = paletteMatch(value, row)
  return <button type="button" className="dp-palette-tile" aria-pressed={checked} disabled={disabled}
    title={paletteLabel(row) + '\n' + colorLine(row)} onClick={() => onChange(readDramaPalette(row))}>
    <Swatches row={row} />
    <span className="dp-palette-label">
      {large && <small>{row.id}</small>}
      <span>{paletteLabel(row)}</span>{checked && <IconCheck size={14} aria-hidden />}
    </span>
    {large && <span className="dp-palette-english">{row.colors.map(c => c.name).join(' · ')}</span>}
  </button>
}

function ImportReview({ prev, next, cancel, confirm }: Offer & { cancel: () => void; confirm: () => void }) {
  const { added, changed, removed, same } = packChange(prev, next)
  const version = [prev?.version, next.version].filter(Boolean).join(' → ')
  const samples = [...changed, ...added]
  return <section className="dp-palette-review">
    <strong>{palettePackLabel(next)} · {next.rows.length} {assetText('套')}</strong>
    <small>{next.id}{version && ' · ' + version}</small>
    {prev && <p>{same ? assetText('当前已收录此版本。') : assetText('同一个配色 Skill。新增 ') + added.length + assetText(' 套，修改 ') + changed.length + assetText(' 套，移除 ') + removed + assetText(' 套。')}</p>}
    <div className="dp-palette-samples">
      {(samples.length ? samples : next.rows).slice(0, 4).map(row => <div key={row.id}><Swatches row={row} />{paletteLabel(row)}</div>)}
    </div>
    <p>{assetText('只读取配色数据，不执行包内代码。缺少的英文色名按色号补充。已使用的配色和历史提示词保持不变。')}</p>
    <div className="dp-palette-actions">
      <button type="button" onClick={cancel}>{assetText('返回方案')}</button>
      <button type="button" className="dp-palette-primary" onClick={confirm}>
        {same ? assetText('切换到此色库') : prev ? assetText('确认更新') : assetText('添加并使用')}
      </button>
    </div>
  </section>
}

function PaletteDialog({ pack, value, onChange, disabled, close }: PalettePickerProps & { pack: PalettePack; close: () => void }) {
  const ownerDocument = useDramaDocument()
  const shelf = useSyncExternalStore(watchPaletteShelf, paletteShelf)
  const dialog = useRef<HTMLDialogElement>(null)
  const file = useRef<HTMLInputElement>(null)
  const [group, setGroup] = useState('')
  const [query, setQuery] = useState('')
  const [reading, setReading] = useState(false)
  const [error, setError] = useState('')
  const [offer, setOffer] = useState<Offer>()
  const groups = ['', ...new Set(pack.rows.map(row => row.group))]
  const keyword = query.trim().toLowerCase()
  const results = pack.rows.filter(row => (!group || row.group === group)
    && [row.id, row.name, paletteLabel(row), row.tags, ...row.colors.flatMap(c => [c.hex, c.name, c.cn])].join(' ').toLowerCase().includes(keyword))

  useLayoutEffect(() => {
    const el = dialog.current!
    el.showModal()
    return () => el.close()
  }, [])

  function switchPack(id: string, update?: Offer) {
    try {
      if (update) installPack(update.next, update.prev)
      else selectPack(id)
      setOffer(undefined)
      setGroup('')
      setQuery('')
      setError('')
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : assetText('未能切换色库，请重试。'))
    }
  }

  async function importFile(input: File) {
    setError('')
    setReading(true)
    try {
      const next = await importPalettePack(input)
      setOffer({ next, prev: paletteShelf().packs.find(item => item.id === next.id) })
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : assetText('导入失败，请检查配色文件。'))
    } finally {
      setReading(false)
    }
  }

  return createPortal(<dialog ref={dialog} className="dp-palette-dialog" data-review={!!offer}
    aria-label={offer ? assetText('确认导入配色 Skill') : assetText('配色方案')}
    onCancel={event => { event.preventDefault(); event.stopPropagation(); close() }}
    onKeyDown={event => {
      event.stopPropagation()
      if (event.key === 'Escape' && !event.nativeEvent.isComposing) { event.preventDefault(); close() }
    }}
    onClick={event => {
      event.stopPropagation()
      if (event.target !== event.currentTarget) return
      const r = event.currentTarget.getBoundingClientRect()
      if (event.clientX < r.left || event.clientX > r.right || event.clientY < r.top || event.clientY > r.bottom) close()
    }}>
    <div className="dp-palette-heading">
      <strong>{offer ? offer.prev ? assetText('更新配色 Skill') : assetText('添加配色 Skill') : assetText('配色方案')}</strong>
      <button type="button" aria-label={assetText('关闭配色方案')} onClick={close}><IconX size={18} /></button>
    </div>
    {(shelf.error || error) && <p role="alert">{shelf.error || error}</p>}
    {offer ? <ImportReview {...offer} cancel={() => { setOffer(undefined); setError('') }}
      confirm={() => switchPack(offer.next.id, offer)} /> : <>
      <div className="dp-palette-filters">
        <label>{assetText('配色 Skill')}
          <select value={pack.id} onChange={e => switchPack(e.target.value)}>
            {shelf.packs.map(p => <option key={p.id} value={p.id}>{palettePackLabel(p)}{p.version && ' · ' + p.version}</option>)}
          </select>
        </label>
        <input type="file" ref={file} accept=".zip,.skill,.md,.json" hidden onChange={event => {
          const input = event.currentTarget.files?.[0]
          event.currentTarget.value = ''
          if (input) void importFile(input)
        }} />
        <button type="button" title={assetText('导入包含色板的 ZIP、.skill、Markdown 或 JSON')} disabled={reading || !!shelf.error} onClick={() => file.current?.click()}>
          <IconUpload size={15} aria-hidden />{reading ? assetText('正在读取…') : assetText('导入 / 更新')}
        </button>
        {pack.id === cinematicPalettePack.id && pack !== cinematicPalettePack &&
          <button type="button" onClick={() => setOffer({ prev: pack, next: cinematicPalettePack })}>{assetText('恢复内置版')}</button>}
        <label className="dp-palette-search"><IconSearch size={16} aria-hidden />
          <input type="search" aria-label={assetText('搜索配色方案')} placeholder={assetText('名称、色号、英文或编号')} value={query} onChange={e => setQuery(e.target.value)} />
        </label>
      </div>
      <div className="dp-palette-groups">
        {groups.map(g => <button type="button" key={g} aria-pressed={group === g}
          onClick={() => setGroup(g)}>{g ? paletteGroupLabel(pack, g) : assetText('全部')} {g ? pack.rows.filter(row => row.group === g).length : pack.rows.length}</button>)}
      </div>
      <div className="dp-palette-grid" key={JSON.stringify([pack.id, group, keyword])}>
        {results.map(row => <Tile large key={row.id} row={row} value={value} disabled={disabled || reading}
          onChange={palette => { onChange(palette); close() }} />)}
        {!results.length && <p>{assetText('当前分类没有匹配的配色方案。')}</p>}
      </div>
      <div className="dp-palette-hint">
        {assetText('点选只替换配色。支持 ZIP、.skill、Markdown 和 JSON。同标识更新，不同标识新增，未写标识时按文件名区分。')}
        {pack === cinematicPalettePack && <details><summary>{assetText('色板来源与许可')}</summary>
          <p>{assetText('G 系列与 W 系列采用 ghibli 和 wesanderson 社区色板中的选色。色名和色号用于设计参考。')}</p>
          <pre>{cinematicPaletteLicense}</pre></details>}
      </div>
    </>}
  </dialog>, ownerDocument.body)
}

export function PalettePicker({ value, profile, asset, onChange, compact = false, disabled, resetLabel = assetText('恢复默认') }: PalettePickerProps) {
  const shelf = useSyncExternalStore(watchPaletteShelf, paletteShelf)
  const pack = shelf.packs.find(p => p.id === shelf.selected) || cinematicPalettePack
  const [open, setOpen] = useState(false)
  const launch = () => setOpen(true)
  const advice = profile?.autoPalette
  const source = advice ? (advice.origin === 'agent' ? assetText('智能体推荐') : assetText('按风格推荐'))
    : asset?.visualProfile?.palette ? assetText('本项选择') : assetText('全剧配色')
  const reset = (value || (!compact && asset?.visualProfile?.noPalette)) && <button type="button" className="dp-palette-reset" disabled={disabled} onClick={() => onChange(undefined)}
    title={resetLabel} aria-label={resetLabel}><IconArrowBackUp size={15} aria-hidden />{!compact && resetLabel}</button>
  return <div className="dp-palette" data-compact={compact}>
    {compact ? <>
      <button type="button" className="dp-palette-opener" disabled={disabled} onClick={launch} aria-haspopup="dialog"
        title={value ? paletteLabel(value) + '\n' + colorLine(value) : assetText('从色库选择配色方案')}>
        {value ? <Swatches row={value} /> : <IconPalette size={16} aria-hidden />}
        <span>{value ? paletteLabel(value) : assetText('选择配色方案')}</span><IconChevronDown size={15} aria-hidden />
      </button>{reset}
    </> : <>
      <div className="dp-palette-line">
        <button type="button" onClick={launch} disabled={disabled} aria-haspopup="dialog">
          <IconPalette size={16} aria-hidden />{palettePackLabel(pack)}
        </button>
        {value && <span title={[advice?.basis, colorLine(value)].filter(Boolean).join('\n')}>{source} · {paletteLabel(value)}</span>}{reset}
        <button type="button" disabled={disabled} onClick={launch} aria-haspopup="dialog">{assetText('全部')} {pack.rows.length} {assetText('套')}<IconChevronRight size={14} aria-hidden /></button>
      </div>
      <div className="dp-palette-quick">
        {quickPalettes(pack, value, profile, asset).map(row => <Tile key={row.id} row={row} value={value} onChange={onChange} disabled={disabled} />)}
      </div>
    </>}
    {open && <PaletteDialog key={pack.id} value={value} pack={pack} disabled={disabled} onChange={onChange} close={() => setOpen(false)} />}
  </div>
}
