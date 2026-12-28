import { assetText } from './assetText'
import { useState } from 'react'
import type { LibraryDocument, LibrarySession } from './librarySession'
import { identityUsageKey, type IdentityRule } from './identity'
import { changeLibraryIdentity, identityCandidates, resolveLibraryIdentityReview } from './identityDocument'
import { categoryLabels, getReportImage } from './reportExport'
import type { DramaAsset } from './model'

type Props = { session: LibrarySession; doc: LibraryDocument; close: () => void }

export function IdentityReviewNotice({ doc, open }: Pick<Props, 'doc'> & { open: () => void }) {
  const count = doc.library.assets.filter(a => a.identityReview && !a.archived && !a.userDeleted).length
  if (!count) return null
  return <div className="drama-analysis-tasks">
    <span role="status">{count} {assetText('张新卡身份待核对，暂不参与出图和视频引用。')}</span>
    <button type="button" onClick={open}>{assetText('核对身份')}</button>
  </div>
}

function SourcePreview({ doc, asset }: { doc: LibraryDocument; asset: DramaAsset }) {
  const image = getReportImage(doc, asset.id)
  return <details>
    <summary>{asset.canonicalName} · {asset.usages.length} {assetText('条使用记录')}</summary>
    {image && <img src={image} alt={asset.name} data-drama-preview-src={image} data-drama-preview-label={asset.name} data-drama-preview-asset={asset.id}
      style={{ height: 70, maxWidth: '100%', objectFit: 'contain' }} />}
    {asset.usages.map((u, i) => <p key={i}>{[u.sceneId + ' · ' + u.sceneName, u.fragment, u.roleName || assetText('公共资产'), u.fit, u.state].filter(Boolean).join(' ／ ')}
      {u.quote && <q>{u.quote}</q>}</p>)}
    {asset.usages.length === 0 && <p>{assetText('仅作参考')}</p>}
  </details>
}

function ReviewPair({ doc, source, pending, resolve }: Pick<Props, 'doc'> & {
  source: DramaAsset; pending: boolean; resolve: (targetId?: string) => void
}) {
  const candidates = identityCandidates(doc, source)
  const [chosenId, setChosenId] = useState('')
  const target = candidates.find(a => a.id === chosenId) ?? (candidates.length === 1 ? candidates[0] : undefined)
  const [confirmed, setConfirmed] = useState<{ source: DramaAsset; target: DramaAsset }>()
  const canMerge = !!target && confirmed?.source === source && confirmed.target === target
  return <>
    <p>「{source.identityReview?.originalName}」{source.identityReview?.reason}</p>
    <SourcePreview doc={doc} asset={source} />
    {candidates.length > 0 ? <label>{assetText('对照原卡')}
      <select disabled={pending} value={target?.id ?? ''} onChange={e => { setChosenId(e.target.value); setConfirmed(undefined) }}>
        {candidates.length > 1 && <option value="">{assetText('选择要对照的原卡')}</option>}
        {candidates.map(card => <option key={card.id} value={card.id}>{card.name} · {card.scope || card.canonicalName}</option>)}
      </select>
    </label> : <p>{assetText('原卡已不在使用中，可将新卡独立保留。')}</p>}
    {target && <>
      <SourcePreview key={target.id} doc={doc} asset={target} />
      <label className="drama-check"><input type="checkbox" disabled={pending} checked={canMerge}
        onChange={e => setConfirmed(e.target.checked ? { source, target } : undefined)} />
        {assetText('确认主体和外观一致，合并后沿用「')}{target.name}{assetText('」的图片和提示词。')}</label>
    </>}
    <div className="drama-segments">
      <button type="button" disabled={pending} onClick={() => resolve()}>{assetText('保留为独立卡')}</button>
      {target && <button type="button" className="primary" disabled={pending || !canMerge}
        onClick={() => resolve(target.id)}>{assetText('合并到原卡')}</button>}
    </div>
  </>
}

export function LibraryIdentityPanel({ session, doc, close }: Props) {
  const [mode, setMode] = useState<'compare' | 'split'>('compare')
  const available = doc.library.assets.filter(a => !a.archived && !a.userDeleted)
  const reviews = available.filter(a => a.identityReview)
  const settled = available.filter(a => !a.identityReview)
  const active = mode === 'compare' ? [...reviews, ...settled] : settled
  const [sourceId, setSourceId] = useState(active[0]?.id ?? '')
  const [targetId, setTargetId] = useState('')
  const [name, setName] = useState('')
  const [edit, setEdit] = useState('')
  const [selected, setSelected] = useState<string[]>([])
  const [confirmed, setConfirmed] = useState(false)
  const [pending, setPending] = useState(false)
  const [message, setMessage] = useState('')
  const source = active.find(a => a.id === sourceId) ?? active[0]
  const alternatives = settled.filter(a => a.category === source?.category && a.id !== source.id)
  const target = alternatives.find(a => a.id === targetId) ?? alternatives[0]
  const usageOptions = [...new Map(source?.usages.map(u => [identityUsageKey(u), u])).entries()]
  const pairIsSeparate = doc.library.identityRules?.some(r => r.kind === 'separate' && source && target &&
    [r.sourceId, r.targetId].includes(source.id) && [r.sourceId, r.targetId].includes(target.id))
  async function submit(rule: IdentityRule | { kind: 'review'; sourceId: string; targetId?: string }) {
    setPending(true); setMessage('')
    try {
      await session.update(current => {
        if (!current) throw new Error(assetText('全剧资产库尚未开启'))
        if (rule.kind === 'review') {
          if (current.library !== doc.library) throw new Error(assetText('资产库已更新，请重新核对'))
          return resolveLibraryIdentityReview(current, rule.sourceId, rule.targetId)
        }
        return changeLibraryIdentity(current, rule)
      })
      if (rule.kind === 'review') {
        setMessage(rule.targetId ? assetText('已合并到原卡。') : assetText('已保留独立卡。'))
        setSourceId(reviews.find(a => a.id !== rule.sourceId)?.id ?? rule.targetId ?? rule.sourceId)
        setTargetId('')
      } else setMessage(rule.kind === 'merge' ? assetText('已合并，图片候选保存在保留卡中。') : rule.kind === 'split' ? assetText('已按所选片段创建独立版本。') : assetText('已记住两项资产分别制作。'))
      if (rule.kind === 'merge') setSourceId(rule.targetId)
      setConfirmed(false); setSelected([]); setName(''); setEdit('')
    } catch (e) { setMessage(e instanceof Error ? e.message : String(e)) }
    finally { setPending(false) }
  }
  return <section className="drama-sheet drama-review-form" aria-label={assetText('整理资产身份')}>
    <header><h2>{assetText('整理资产身份')}</h2><button type="button" onClick={close}>{assetText('关闭')}</button></header>
    <div className="drama-segments">{([['compare', assetText('对照两张卡')], ['split', assetText('按片段拆分')]] as const).map(([value, label]) =>
      <button type="button" disabled={pending} aria-pressed={mode === value} key={value} onClick={() => { setMode(value); setMessage(''); setConfirmed(false); setSelected([]) }}>{label}</button>)}</div>
    {source ? <>
      <label>{mode === 'split' ? assetText('原资产') : assetText('待整理的卡')}<select disabled={pending} value={source.id} onChange={e => {
        setSourceId(e.target.value); setTargetId(''); setConfirmed(false); setSelected([]); setMessage('')
      }}>{active.map(a => <option key={a.id} value={a.id}>{a.identityReview && assetText('待核对 · ')}{assetText(categoryLabels[a.category])} · {a.name}</option>)}</select></label>
      {source.identityReview ? <ReviewPair key={source.id} doc={doc} source={source} pending={pending}
        resolve={targetId => void submit({ kind: 'review', sourceId: source.id, targetId })} />
        : <SourcePreview doc={doc} asset={source} />}
      {mode === 'compare' && !source.identityReview && (target ? <>
        <label>{assetText('保留的卡')}<select value={target.id} onChange={e => { setTargetId(e.target.value); setConfirmed(false); setMessage('') }}>
          {alternatives.map(a => <option key={a.id} value={a.id}>{a.name} · {a.canonicalName}</option>)}</select></label>
        <SourcePreview doc={doc} asset={target} />
        {pairIsSeparate && <p>{assetText('已标记为分别制作')}</p>}
        <label className="drama-check"><input type="checkbox" checked={confirmed} onChange={e => setConfirmed(e.target.checked)} />
          {assetText('这两张卡表现同一主体和同一外观，使用记录可共用「')}{target.name}{assetText('」的选定图。')}</label>
        <div className="drama-segments">
          <button type="button" disabled={pending || pairIsSeparate} onClick={() => void submit({ kind: 'separate', sourceId: source.id, targetId: target.id })}>{assetText('保持分别')}</button>
          <button type="button" className="primary" disabled={pending || !confirmed} onClick={() => void submit({ kind: 'merge', sourceId: source.id, targetId: target.id })}>{assetText('合并到保留卡')}</button>
        </div>
      </> : <p>{assetText('此类别内仅有这一张卡')}</p>)}
      {mode === 'split' && <>
        <fieldset><legend>{assetText('移到新版本的使用片段')}</legend>
          {usageOptions.map(([key, u]) => <label className="drama-check" key={key}><input type="checkbox" checked={selected.includes(key)}
            onChange={e => setSelected(e.target.checked ? [...selected, key] : selected.filter(k => k !== key))} />
            {[u.sceneId, u.fragment || u.sceneName, u.roleName || assetText('公共资产')].join(' · ')}</label>)}
          {!usageOptions.length && <p>{assetText('此卡没有可拆分的出场记录')}</p>}
        </fieldset>
        <label>{assetText('新版本名')}<input value={name} onChange={e => setName(e.target.value)} /></label>
        <label>{assetText('基于「')}{source.name}{assetText('」制作时要改什么')}<textarea rows={3} value={edit} onChange={e => setEdit(e.target.value)} /></label>
        <button type="button" className="primary" disabled={pending || !selected.length || !name.trim() || !edit.trim()}
          onClick={() => void submit({ kind: 'split', sourceId: source.id, targetId: 'drama-split-' + crypto.randomUUID(), name: name.trim(), editPrompt: edit.trim(), uses: selected })}>{assetText('创建独立版本')}</button>
      </>}
    </> : <p>{assetText('当前没有在用资产')}</p>}
    {!!doc.library.identityIssues?.length && <ul>{doc.library.identityIssues.map((issue, i) => <li key={i}>{issue}</li>)}</ul>}
    {message && <p role="status">{message}</p>}
  </section>
}
