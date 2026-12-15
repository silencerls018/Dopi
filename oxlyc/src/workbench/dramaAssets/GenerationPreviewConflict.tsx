import React from 'react'
import type { DramaAsset } from './model'

function describeAssets(ids: string[], assets: DramaAsset[], projectMissing?: boolean) {
  if (projectMissing) return '全剧缺失素材'
  const asset = assets.find(item => item.id === ids[0])
  if (!asset) return ids.length ? `${ids.length} 项资产` : '所选资产'
  const name = asset.variant && !asset.name.includes(asset.variant) ? `${asset.name}（${asset.variant}）` : asset.name
  return ids.length > 1 ? `${name} 等 ${ids.length} 项` : name
}

type Props = {
  assets: DramaAsset[]
  existing?: { ids: string[]; projectMissing?: boolean }
  requested: { target: string[]; missing?: boolean }
  running: boolean
  onBack: () => void
  onReview: () => void
  onSwitch: () => Promise<void>
}

export function GenerationPreviewConflict({ assets, existing, requested, running, onBack, onReview, onSwitch }: Props) {
  const dialog = React.useRef<HTMLDialogElement>(null)
  const titleId = React.useId()
  const [switching, setSwitching] = React.useState(false)
  const [error, setError] = React.useState('')
  React.useLayoutEffect(() => {
    const element = dialog.current!
    element.showModal()
    return () => element.close()
  }, [])

  const switchPreview = async () => {
    setSwitching(true)
    setError('')
    try {
      await onSwitch()
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : String(cause))
      setSwitching(false)
    }
  }
  return <dialog ref={dialog} aria-labelledby={titleId} className="drama-sheet drama-preview-conflict"
    onCancel={event => { event.preventDefault(); event.stopPropagation(); if (!switching) onBack() }}>
    <header><h2 id={titleId}>{existing ? '已有写词预览' : '打开生成设置'}</h2>
      <button type="button" disabled={switching} onClick={onBack}>返回</button></header>
    <dl>
      {existing && <><dt>已有预览</dt><dd>{describeAssets(existing.ids, assets, existing.projectMissing)}</dd></>}
      <dt>本次生成</dt><dd>{describeAssets(requested.target, assets, requested.missing)}</dd>
    </dl>
    {existing && <p>{running ? '正在写词，可打开已有预览查看进度或取消写词。' : '切换会放弃已有预览及其中的手动修改。'}</p>}
    {error && <p role="alert">{error}</p>}
    <footer>
      {existing && <button type="button" className="primary" disabled={switching} onClick={onReview}>查看已有预览</button>}
      {!running && <button type="button" disabled={switching} onClick={() => void switchPreview()}>
        {switching ? '正在切换…' : existing ? '放弃旧预览并切换' : '打开生成设置'}
      </button>}
    </footer>
  </dialog>
}
