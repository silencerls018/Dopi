import { useState } from 'react'
import type { LibraryDocument, LibrarySession } from './librarySession'
import { identityUsageKey, type IdentityRule } from './identity'
import { changeLibraryIdentity } from './identityDocument'
import { categoryLabels, getReportImage } from './reportExport'
import type { DramaAsset } from './model'

type Props = { session: LibrarySession; doc: LibraryDocument; close: () => void }

function SourcePreview({ doc, asset }: { doc: LibraryDocument; asset: DramaAsset }) {
  const image = getReportImage(doc, asset.id)
  return <details>
    <summary>{asset.canonicalName} · {asset.usages.length} 条使用记录</summary>
    {image && <img src={image} alt={asset.name} data-drama-preview-src={image} data-drama-preview-label={asset.name} data-drama-preview-asset={asset.id}
      style={{ height: 70, maxWidth: '100%', objectFit: 'contain' }} />}
    {asset.usages.map((u, i) => <p key={i}>{[u.sceneId + ' · ' + u.sceneName, u.fragment, u.roleName || '公共资产', u.fit, u.state].filter(Boolean).join(' ／ ')}
      {u.quote && <q>{u.quote}</q>}</p>)}
    {asset.usages.length === 0 && <p>仅作参考</p>}
  </details>
}

export function LibraryIdentityPanel({ session, doc, close }: Props) {
  const active = doc.library.assets.filter(a => !a.archived)
  const [mode, setMode] = useState<'compare' | 'split'>('compare')
  const [sourceId, setSourceId] = useState(active[0]?.id ?? '')
  const [targetId, setTargetId] = useState('')
  const [name, setName] = useState('')
  const [edit, setEdit] = useState('')
  const [selected, setSelected] = useState<string[]>([])
  const [confirmed, setConfirmed] = useState(false)
  const [pending, setPending] = useState(false)
  const [message, setMessage] = useState('')
  const source = active.find(a => a.id === sourceId) ?? active[0]
  const alternatives = active.filter(a => a.category === source?.category && a.id !== source.id)
  const target = alternatives.find(a => a.id === targetId) ?? alternatives[0]
  const usageOptions = [...new Map(source?.usages.map(u => [identityUsageKey(u), u])).entries()]
  const pairIsSeparate = doc.library.identityRules?.some(r => r.kind === 'separate' && source && target &&
    [r.sourceId, r.targetId].includes(source.id) && [r.sourceId, r.targetId].includes(target.id))
  async function submit(rule: IdentityRule) {
    setPending(true); setMessage('')
    try {
      await session.update(current => {
        if (!current) throw new Error('全剧资产库尚未开启')
        return changeLibraryIdentity(current, rule)
      })
      setMessage(rule.kind === 'merge' ? '已合并，图片候选保存在保留卡中。' : rule.kind === 'split' ? '已按所选片段创建独立版本。' : '已记住两项资产分别制作。')
      if (rule.kind === 'merge') setSourceId(rule.targetId)
      setConfirmed(false); setSelected([]); setName(''); setEdit('')
    } catch (e) { setMessage(e instanceof Error ? e.message : String(e)) }
    finally { setPending(false) }
  }
  return <section className="drama-sheet drama-review-form" aria-label="整理资产身份">
    <header><h2>整理资产身份</h2><button type="button" onClick={close}>关闭</button></header>
    <div className="drama-segments">{([['compare', '对照两张卡'], ['split', '按片段拆分']] as const).map(([value, label]) =>
      <button type="button" aria-pressed={mode === value} key={value} onClick={() => { setMode(value); setMessage('') }}>{label}</button>)}</div>
    {source ? <>
      <label>{mode === 'split' ? '原资产' : '待整理的卡'}<select value={source.id} onChange={e => {
        setSourceId(e.target.value); setTargetId(''); setConfirmed(false); setSelected([]); setMessage('')
      }}>{active.map(a => <option key={a.id} value={a.id}>{categoryLabels[a.category]} · {a.name}</option>)}</select></label>
      <SourcePreview doc={doc} asset={source} />
      {mode === 'compare' && (target ? <>
        <label>保留的卡<select value={target.id} onChange={e => { setTargetId(e.target.value); setConfirmed(false); setMessage('') }}>
          {alternatives.map(a => <option key={a.id} value={a.id}>{a.name} · {a.canonicalName}</option>)}</select></label>
        <SourcePreview doc={doc} asset={target} />
        {pairIsSeparate && <p>已标记为分别制作</p>}
        <label className="drama-check"><input type="checkbox" checked={confirmed} onChange={e => setConfirmed(e.target.checked)} />
          这两张卡表现同一主体和同一外观，使用记录可共用「{target.name}」的选定图。</label>
        <div className="drama-segments">
          <button type="button" disabled={pending || pairIsSeparate} onClick={() => void submit({ kind: 'separate', sourceId: source.id, targetId: target.id })}>保持分别</button>
          <button type="button" className="primary" disabled={pending || !confirmed} onClick={() => void submit({ kind: 'merge', sourceId: source.id, targetId: target.id })}>合并到保留卡</button>
        </div>
      </> : <p>此类别内仅有这一张卡</p>)}
      {mode === 'split' && <>
        <fieldset><legend>移到新版本的使用片段</legend>
          {usageOptions.map(([key, u]) => <label className="drama-check" key={key}><input type="checkbox" checked={selected.includes(key)}
            onChange={e => setSelected(e.target.checked ? [...selected, key] : selected.filter(k => k !== key))} />
            {[u.sceneId, u.fragment || u.sceneName, u.roleName || '公共资产'].join(' · ')}</label>)}
          {!usageOptions.length && <p>此卡没有可拆分的出场记录</p>}
        </fieldset>
        <label>新版本名<input value={name} onChange={e => setName(e.target.value)} /></label>
        <label>基于「{source.name}」制作时要改什么<textarea rows={3} value={edit} onChange={e => setEdit(e.target.value)} /></label>
        <button type="button" className="primary" disabled={pending || !selected.length || !name.trim() || !edit.trim()}
          onClick={() => void submit({ kind: 'split', sourceId: source.id, targetId: 'drama-split-' + crypto.randomUUID(), name: name.trim(), editPrompt: edit.trim(), uses: selected })}>创建独立版本</button>
      </>}
    </> : <p>当前没有在用资产</p>}
    {!!doc.library.identityIssues?.length && <ul>{doc.library.identityIssues.map((issue, i) => <li key={i}>{issue}</li>)}</ul>}
    {message && <p role="status">{message}</p>}
  </section>
}
