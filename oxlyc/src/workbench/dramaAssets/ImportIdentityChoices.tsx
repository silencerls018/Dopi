import { useTranslation } from 'react-i18next'
import { flowLabel } from './assetFlowLabels'
import { useState } from 'react'
import type { IdentityRule } from './identity'
import type { DramaAsset } from './model'

export type PairDecision = Extract<IdentityRule, { kind: 'separate' | 'merge' }>

export function ImportIdentityChoices({
  assets,
  rules,
  change,
}: {
  assets: DramaAsset[]
  rules: PairDecision[]
  change: (rules: PairDecision[]) => void
}) {
  useTranslation()
  const [left, setLeft] = useState('')
  const [right, setRight] = useState('')
  const used = new Set(rules.flatMap((r) => [r.sourceId, r.targetId]))
  const options = assets.filter((a) => !a.archived && !used.has(a.id))
  const a = options.find((x) => x.id === left)
  const peers = options.filter((x) => x.id !== left && x.category === a?.category)
  const b = peers.find((x) => x.id === right)
  function display(asset: DramaAsset) {
    return (
      <div>
        <strong>{asset.canonicalName}</strong>
        {asset.usages.map((u, i) => (
          <p key={i}>
            {u.sceneId}
            {u.fragment && ' · ' + u.fragment}
            {u.quote && '　' + u.quote}
          </p>
        ))}
      </div>
    )
  }
  function decide(kind: PairDecision['kind']) {
    if (!a || !b) return
    change([...rules, { kind, sourceId: a.id, targetId: b.id }])
    setLeft('')
    setRight('')
  }
  return (
    <details>
      <summary>{flowLabel('对照原文，确认跨场资产身份')}{rules.length > 0 && flowLabel('（') + rules.length + flowLabel(' 对）')}</summary>
      <p>{flowLabel('如果两张卡可能是同一外观，可对照它们的出场原文，选择合并或分别制作。')}</p>
      <label>
        {flowLabel('待核对资产')}
        <select
          value={left}
          onChange={(e) => {
            setLeft(e.target.value)
            setRight('')
          }}
        >
          <option value="">{flowLabel('选择一张卡')}</option>
          {options.map((x) => (
            <option key={x.id} value={x.id}>
              {x.name} · {x.canonicalName}
            </option>
          ))}
        </select>
      </label>
      {a && (
        <>
          <label>
            {flowLabel('对照并保留的卡')}
            <select value={right} onChange={(e) => setRight(e.target.value)}>
              <option value="">{flowLabel('选择同类别资产')}</option>
              {peers.map((x) => (
                <option key={x.id} value={x.id}>
                  {x.name} · {x.canonicalName}
                </option>
              ))}
            </select>
          </label>
          {display(a)}
        </>
      )}
      {b && (
        <>
          {display(b)}
          <div className="drama-segments">
            <button onClick={() => decide('merge')}>{flowLabel('同一外观，合并到「')}{b.name}{flowLabel('」')}</button>
            <button onClick={() => decide('separate')}>{flowLabel('分别制作')}</button>
          </div>
        </>
      )}
      {rules.map((r, i) => (
        <p key={r.sourceId}>
          {assets.find((x) => x.id === r.sourceId)?.name}{flowLabel(' 与 ')}{assets.find((x) => x.id === r.targetId)?.name}
          {r.kind === 'merge' ? flowLabel(' · 确认后合并') : flowLabel(' · 分别制作')}{' '}
          <button onClick={() => change(rules.filter((_, index) => i !== index))}>{flowLabel('撤销')}</button>
        </p>
      ))}
    </details>
  )
}
