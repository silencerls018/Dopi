import { assetText } from './assetText'
import { useState } from 'react'
import type { CharacterGraph } from './characterGraph'
import { characterGraphPortrait, portraitStatus } from './characterGraphAssets'

export function CharacterAvatar({ graph, roleKey, scene = '' }: {
  graph: CharacterGraph
  roleKey: string
  scene?: string
}) {
  const [failed, setFailed] = useState<string>()
  const name = graph.roles.get(roleKey)?.name ?? ''
  const look = characterGraphPortrait(graph.assetsByRole.get(roleKey), scene)
  const url = look?.finalImageUrl
  const unavailable = !!url && failed === url
  const status = unavailable ? assetText('定稿图加载失败') : portraitStatus(look)
  const initial = Array.from(name.trim())[0] || assetText('人')
  // Only turnarounds made by the app have a known front portrait cell.
  return <span className="dr-rel-avatar" aria-hidden title={[name, look?.name, status].filter(Boolean).join(' · ')}
    data-sheet={look?.finalImageLabel === '正式三视图' || undefined}>
    {url && !unavailable ? <img key={url} alt="" src={url} loading="lazy" decoding="async" draggable={false}
      data-drama-preview-src={url} data-drama-preview-label={look?.name || name}
      onError={() => setFailed(url)} /> : initial}
  </span>
}
