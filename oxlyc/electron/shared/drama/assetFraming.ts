import type { DramaAsset } from './model'

export function defaultAssetAspect(category: DramaAsset['category']): '9:16' | '21:9' | '16:9' {
  return category === 'scene' ? '21:9' : category === 'prop' ? '16:9' : '9:16'
}
