import { assetText } from '../assetText'
import { useLayoutEffect, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import { IconArrowBackUp, IconFileText, IconLock, IconLockOpen, IconX } from '@tabler/icons-react'
import type { DramaAsset, DramaLibrary } from '../../../../electron/shared/drama/model'
import {
  mergeVisualProfile, readVisualProfile, visualFieldLabels, visualKeyApplies, visualKeys, visualPrompt, visualValueLimit,
  type DramaVisualProfile, type VisualField, type VisualKey,
} from '../../../../electron/shared/drama/visualProfile'
import { extractVisualProfile, updateVisualAnalysis } from '../../../../electron/shared/drama/visualAnalysis'
import { PalettePicker } from '../palette/PalettePicker'
import { activePalettePack } from '../palette/paletteLibrary'
import { paletteAdvice, sharedStyle } from '../../../../electron/shared/drama/palette/recommend'
import { useDramaDocument } from '../dramaPopup'
import './visualProfile.css'

type Props = {
  library: DramaLibrary
  script: string
  asset?: DramaAsset
  onSave: (profile: DramaVisualProfile) => void | Promise<void>
  onClose: () => void
  renderPrompt?: (asset: DramaAsset, profile: DramaVisualProfile) => string
}
const labels = { get fact() { return assetText('原文') }, get inference() { return assetText('推断') }, get manual() { return assetText('手动') } }
const categories = { get character() { return assetText('人物') }, get scene() { return assetText('场景') }, get prop() { return assetText('道具') } }
const itemName = (a: DramaAsset) => {
  const variant = a.variant.trim()
  const name = a.name.trim()
  if (!variant || name.includes(variant)) return name
  return [name, variant].filter(Boolean).join(' · ')
}

function FieldButton({ label, override, locked, disabled, onClick }: {
  label: string; override?: boolean; locked?: boolean; disabled?: boolean; onClick: () => void
}) {
  const title = override ? label + assetText('跟随全剧') : (locked ? assetText('解锁') : assetText('锁定')) + label
  return <button type="button" title={title} aria-label={title} aria-pressed={override ? undefined : !!locked}
    disabled={disabled} onClick={onClick}>
    {override ? <IconArrowBackUp size={16} /> : locked ? <IconLock size={16} /> : <IconLockOpen size={16} />}
  </button>
}

function Preview({ library, asset, draft, renderPrompt }: Pick<Props, 'library' | 'asset' | 'renderPrompt'> & { draft: DramaVisualProfile }) {
  const assets = asset ? [asset] : library.assets.filter(a => !a.archived && !a.userDeleted)
  const [selected, select] = useState('')
  const current = assets.find(a => a.id === selected) || assets[0]
  const effective = mergeVisualProfile(asset ? library.visualProfile : draft, asset ? draft : current?.visualProfile)
  const text = current && (renderPrompt?.(current, effective)
    ?? [current.prompt, visualPrompt(effective, current)].filter(Boolean).join('\n\n'))
  return <section className="dv-preview">
    <div className="dv-row dv-preview-top"><b>{assetText('提示词预览')}</b>
      {asset ? <small>{categories[asset.category]}</small> : Object.entries(categories).map(([value, label]) => {
        const first = assets.find(a => a.category === value)
        return <button type="button" key={value} aria-pressed={current?.category === value} disabled={!first}
          onClick={() => { if (first) select(first.id) }}>{label}</button>
      })}
    </div>
    {asset ? <strong>{itemName(asset)}</strong> : current && <select value={current.id} aria-label={assetText('预览资产')}
      onChange={e => select(e.currentTarget.value)}>
      {Object.entries(categories).map(([value, label]) => {
        const group = assets.filter(a => a.category === value)
        return group.length > 0 && <optgroup key={value} label={label}>
          {group.map(a => <option key={a.id} value={a.id}>{itemName(a)}</option>)}
        </optgroup>
      })}
    </select>}
    <div className="dv-text">{text || (current ? assetText('这项资产还没有提示词。') : assetText('添加资产后，可预览不同资产的提示词。'))}</div>
    <small>{assetText('预览包含本项单独设置的内容。纯文本 Skill 保留原文，视觉设定供写词时参考。保存不会重新生成图片。')}</small>
  </section>
}

export function VisualProfileDialog({ library, script, asset, onSave, onClose, renderPrompt }: Props) {
  const owner = useDramaDocument()
  const dialog = useRef<HTMLDialogElement>(null)
  const [draft, setDraft] = useState<DramaVisualProfile>(() => readVisualProfile(asset ? asset.visualProfile : library.visualProfile) ?? {})
  const [selection, setSelection] = useState<VisualKey>('era')
  const [extracting, setExtracting] = useState(false)
  const [source, setSource] = useState(script)
  const [status, setStatus] = useState('')
  const [saving, setSaving] = useState(false)
  const recommend = () => paletteAdvice(draft.fields ? { fields: draft.fields } : sharedStyle(library), activePalettePack())
  const proposed = !asset && !draft.palette && !draft.noPalette && !draft.paletteLocked
    ? paletteAdvice(draft, activePalettePack()) ?? (!draft.fields ? draft.autoPalette : undefined) : draft.autoPalette
  const project = { ...draft, autoPalette: proposed }
  const effective = asset ? mergeVisualProfile(library.visualProfile, draft) : mergeVisualProfile(project, undefined)
  const active = effective.fields?.[selection]
  const keys = visualKeys.filter(k => !asset || visualKeyApplies(k, asset))
  useLayoutEffect(() => {
    const el = dialog.current!
    el.showModal()
    return () => el.close()
  }, [])

  function edit(key: VisualKey, item?: VisualField) {
    const fields = { ...draft.fields }
    if (item) fields[key] = item
    else delete fields[key]
    setDraft({ ...draft, fields })
    setSelection(key)
    setStatus('')
  }
  function extract() {
    const result = extractVisualProfile(source)
    const updated = updateVisualAnalysis(draft, result, 'user') ?? draft
    const changed = keys.filter(k => updated.fields?.[k] !== draft.fields?.[k])
    if (!changed.length) {
      setStatus(result.fields ? assetText('有依据的字段均已锁定。') : assetText('没有找到明确依据，已保留现有设定。可补充“时代背景”“美术风格”等说明。'))
      return
    }
    setDraft(updated)
    setSelection(changed[0])
    setExtracting(false)
    setStatus(assetText('已提取 ') + changed.length + assetText(' 项，请核对依据后保存。'))
  }
  async function save() {
    setSaving(true)
    try {
      await onSave(readVisualProfile(asset ? draft : project) ?? {})
      onClose()
    } catch (error) {
      setStatus(error instanceof Error ? error.message : assetText('保存失败，请重试。'))
      setSaving(false)
    }
  }
  return createPortal(<dialog ref={dialog} aria-label={asset ? assetText('本项视觉设定') : assetText('全剧视觉设定')} className="dv-dialog"
    onCancel={e => { e.preventDefault(); if (!saving) onClose() }}>
    <header className="dv-row">
      <div className="dv-title"><strong>{asset ? assetText('本项视觉设定') : assetText('全剧视觉设定')}</strong>
        <small>{asset ? itemName(asset) : library.title}</small></div>
      {asset ? <button type="button" onClick={() => { setDraft({}); setStatus(assetText('已恢复全剧设定，保存后生效。')) }}>
        <IconArrowBackUp size={16} />{assetText('全部跟随全剧')}</button> :
        <button type="button" aria-expanded={extracting} onClick={() => { setExtracting(!extracting); setStatus('') }}>
          <IconFileText size={16} />{assetText('从剧本提取')}</button>}
      <button type="button" aria-label={assetText('关闭')} disabled={saving} onClick={onClose}><IconX size={18} /></button>
    </header>
    <div className="dv-grid">
      <section className="dv-fields">
        {extracting && <div className="dv-source">
          <label>{assetText('当前项目剧本或美术说明')}
            <textarea aria-label={assetText('剧本原文')} placeholder={assetText('粘贴剧本，或按每行一个字段填写，例如“时代背景：…”')}
              value={source} onChange={e => setSource(e.currentTarget.value)} />
          </label>
          <div className="dv-row"><small>{assetText('本机提取，只更新有依据且未锁定的项。此处修改不影响剧本。')}</small>
            <button type="button" disabled={!source.trim()} onClick={extract}>{assetText('提取并预览')}</button></div>
        </div>}
        <small>{asset ? assetText('只修改这项资产。清空某项可跳过该设定，点右侧箭头恢复跟随全剧。') :
          assetText('点选字段查看原文依据。锁定后重新提取会保留该项，缺少依据可留空。')}</small>
        {keys.map(key => {
          const item = effective.fields?.[key]
          const own = draft.fields?.[key]
          const label = visualFieldLabels[key]
          return <div key={key} className="dv-field" data-current={key === selection}>
            <label htmlFor={'dv-' + key}>{label}</label>
            <input type="text" id={'dv-' + key} value={item?.value ?? ''} placeholder={assetText('未设定')} title={item?.value}
              readOnly={!asset && own?.locked}
              maxLength={visualValueLimit} onFocus={() => setSelection(key)}
              onChange={e => edit(key, { source: 'manual', value: e.currentTarget.value, locked: own?.locked })} />
            <button type="button" className="dv-tag" data-type={item?.source} aria-label={assetText('查看') + label + assetText('依据')}
              onClick={() => setSelection(key)}>{asset && !own ? assetText('全剧') : item ? labels[item.source] : assetText('待定')}</button>
            <FieldButton label={label} override={!!asset} locked={own?.locked} disabled={!!asset && !own}
              onClick={() => edit(key, asset || (own?.locked && !own.value) ? undefined
                : { value: '', source: 'manual', ...own, locked: !own?.locked })} />
          </div>
        })}
        <div className="dv-evidence">
          <b>{visualFieldLabels[selection]} · {active?.value ? labels[active.source] : assetText('待定')}</b>
          <span>{active?.quote || (active?.value ? assetText('由用户手动设定。') : assetText('暂无剧本依据。'))}</span>
          {!!active?.value && <label className="dv-row">{assetText('英文短语')}
            <input type="text" value={active.en || ''} maxLength={visualValueLimit} placeholder={assetText('选填，留空沿用上方文本')}
              readOnly={!asset && active.locked}
              onChange={e => edit(selection, { value: active.value, source: 'manual', en: e.currentTarget.value, locked: draft.fields?.[selection]?.locked })} />
          </label>}
        </div>
        <div className="dv-row dv-palette"><b>{assetText('配色方案')}</b>
          <PalettePicker compact value={effective.palette} resetLabel={assetText('不使用配色')} disabled={!asset && draft.paletteLocked}
            onChange={palette => setDraft({ ...draft, palette, noPalette: !palette || undefined })} />
          {asset && !draft.noPalette && !draft.palette && <small>{assetText('跟随全剧')}</small>}
          <FieldButton label={assetText('配色方案')} override={!!asset} locked={draft.paletteLocked}
            disabled={!!asset && !draft.palette && !draft.noPalette}
            onClick={() => setDraft(asset ? { ...draft, palette: undefined, noPalette: undefined }
              : { ...project, paletteLocked: !draft.paletteLocked })} />
        </div>
        {!asset && <div className="dv-row">
          {effective.autoPalette && <small title={effective.autoPalette.basis}>
            {effective.autoPalette.origin === 'agent' ? assetText('智能体推荐') : assetText('按风格推荐')} · {effective.autoPalette.choice.name}
          </small>}
          <button type="button" disabled={!!draft.paletteLocked} onClick={() => {
            const autoPalette = recommend()
            if (!autoPalette) { setStatus(assetText('请先补充影片类型或美术风格。现有选择已保留。')); return }
            setDraft({ ...draft, autoPalette, palette: undefined, noPalette: undefined })
            setStatus(assetText('按当前色库推荐「') + autoPalette.choice.name + assetText('」，保存后应用。'))
          }}>{assetText('按当前色库推荐')}</button>
        </div>}
      </section>
      <Preview library={library} asset={asset} draft={asset ? draft : project} renderPrompt={renderPrompt} />
    </div>
    <footer className="dv-row">
      <small role="status">{status || (asset ? assetText('保存仅影响本项。') : assetText('仅应用于当前项目。'))}</small>
      <button type="button" disabled={saving} onClick={onClose}>{assetText('取消')}</button>
      <button type="button" className="dv-save" disabled={saving} onClick={save}>{saving ? assetText('正在保存…') : asset ? assetText('保存本项') : assetText('保存全剧设定')}</button>
    </footer>
  </dialog>, owner.body)
}
