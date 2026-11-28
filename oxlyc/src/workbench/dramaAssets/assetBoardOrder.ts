import type { DramaAsset, DramaScene } from './model'

export const boardOrders = { script: '按剧本顺序', name: '按名称', appearance: '按首次出场' } as const
export type BoardOrder = keyof typeof boardOrders

const byName = new Intl.Collator('zh-CN', { numeric: true, sensitivity: 'base' })

export function orderBoardAssets(assets: DramaAsset[], scenes: readonly DramaScene[], order: BoardOrder): DramaAsset[] {
  if (order === 'script') return assets
  if (order === 'name') return [...assets].sort((a, b) => byName.compare(a.name, b.name))
  const sceneIndex = new Map(scenes.map((scene, i) => [scene.id, i]))
  const first = new Map(assets.map(asset => [asset.id, asset.usages.reduce((earliest, usage) =>
    Math.min(earliest, sceneIndex.get(usage.sceneId) ?? scenes.length), scenes.length)]))
  return [...assets].sort((a, b) => first.get(a.id)! - first.get(b.id)!)
}

export function readBoardOrder(key: string): BoardOrder {
  try {
    const value = localStorage.getItem(key)
    if (value === 'name' || value === 'appearance') return value
  } catch { /* Local preferences can be unavailable in a restricted session. */ }
  return 'script'
}
