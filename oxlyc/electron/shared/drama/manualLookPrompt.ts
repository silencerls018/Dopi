import type { DramaAssetCategory } from './model'

export function manualLookDefaultPrompt(category: DramaAssetCategory, variant: string, kind: 'outfit' | 'state') {
  if (kind === 'outfit' && category === 'character') return '让图1中的人物换上' + variant
  const subject = category === 'character' ? '人物' : category === 'scene' ? '场景' : '道具'
  return '将图1中的' + subject + '调整为' + variant
}
