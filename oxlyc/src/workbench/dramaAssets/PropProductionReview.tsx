import { assetText } from './assetText'
import { useState } from 'react'
import type { DramaLibrary } from './model'
import { propHosts, type PropProduction } from '../../../electron/shared/drama/productionRules'

export function PropProductionReview({ library, onChoose }: {
  library: DramaLibrary
  onChoose: (id: string, decision: NonNullable<PropProduction['decision']>, hostId?: string) => void | Promise<void>
}) {
  const [hosts, setHosts] = useState<Record<string, string>>({})
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const props = library.assets.filter(a => !a.archived && a.propProduction)
  const pending = props.filter(a => a.propProduction?.status === 'review' && !a.propProduction.decision)
  if (!props.length) return null
  async function choose(id: string, decision: NonNullable<PropProduction['decision']>, hostId?: string) {
    setBusy(true)
    setError('')
    try { await onChoose(id, decision, hostId) }
    catch (err) { setError(err instanceof Error ? err.message : String(err)) }
    finally { setBusy(false) }
  }
  function row(asset: (typeof props)[number]) {
    const production = asset.propProduction!
    const evidence = [...new Set(asset.usages.flatMap(u => u.quote ? [u.sceneId + ' · ' + u.quote] : []))]
    const options = propHosts(library, asset)
    const scenes = options.filter(a => a.category === 'scene')
    const defaultHost = scenes.length === 1 ? scenes[0].id : options.length === 1 ? options[0].id : ''
    const host = hosts[asset.id] ?? (production.decision === 'integrated' ? production.hostId ?? '' : defaultHost)
    const decision = production.decision ?? production.status
    return <fieldset key={asset.id} disabled={busy} className="drama-prop-choice">
      <legend>{asset.canonicalName}</legend>
      {!evidence.length && <p>{asset.scope && asset.scope + ' · '}{assetText('缺少可核对的原文摘句')}</p>}
      {evidence.map(text => <p key={text}>{text}</p>)}
      <p>{production.reason || assetText('工作稿未说明单独制作的理由。')}</p>
      {!!options.length && <label>{assetText('随哪项制作')} <select value={host} onChange={e => setHosts({ ...hosts, [asset.id]: e.target.value })}>
        <option value="">{assetText('仅记在场次中')}</option>{options.map(a => <option key={a.id} value={a.id}>{a.category === 'scene' ? assetText('场景') : assetText('造型')} · {a.canonicalName}</option>)}
      </select></label>}
      <div className="drama-segments">
        <button type="button" aria-pressed={decision === 'independent'} onClick={() => void choose(asset.id, 'independent')}>{assetText('单独做道具')}</button>
        <button type="button" aria-pressed={decision === 'integrated'} onClick={() => void choose(asset.id, 'integrated', host || undefined)}>{assetText('随场景／造型制作')}</button>
      </div>
    </fieldset>
  }
  const resolved = props.filter(a => a.propProduction?.status !== 'review' || a.propProduction.decision)
  return <section aria-label={assetText('道具制作取舍')}>
    {!!pending.length && <><h3>{assetText('待确认道具（')}{pending.length}）</h3>
      <p>{assetText('这些物件会保留在场次记录中，选择「单独做道具」后才进入出图清单。')}</p>{pending.map(row)}</>}
    {!!resolved.length && <details><summary>{assetText('查看已分类道具（')}{resolved.length}）</summary>{resolved.map(row)}</details>}
    {error && <p role="alert">{error}</p>}
  </section>
}
