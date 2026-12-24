import type { DramaLibrary, DramaAssetCategory } from './model'
import { includePropsInPrompt, isProductionAsset } from './productionRules'
import { getDramaStatePromptText } from './statePromptText'
import { imagePromptBody } from './imagePromptBody'
import { dramaAssetImagePrompt } from './wardrobeEdit'

export type DramaPromptFile = { relativePath: string } | { error: string }

const categories: [DramaAssetCategory, string][] = [['character', '人物'], ['scene', '场景'], ['prop', '道具']]

function inline(text: string) {
  return text.replace(/\s+/gu, ' ').trim().replace(/&/gu, '&amp;').replace(/</gu, '&lt;')
    .replace(/([\\`*_[\]#|~])/gu, '\\$1')
}

function promptBlock(prompt: string) {
  let width = 3
  for (const run of prompt.matchAll(/`+/gu)) width = Math.max(width, run[0].length + 1)
  const fence = '`'.repeat(width)
  return fence + 'text\n' + prompt + '\n' + fence
}

export function renderDramaPromptMarkdown(library: DramaLibrary) {
  const sections = ['# ' + inline(library.title || '全剧') + ' · 资产提示词']
  for (const [category, label] of categories) {
    const assets = library.assets.filter(a => !a.archived && a.category === category)
    if (!assets.length) continue
    sections.push('## ' + label)
    for (const asset of assets) {
      const display = asset.name === asset.canonicalName ? asset.name : asset.name + '（' + asset.canonicalName + '）'
      sections.push('### ' + inline(display))
      if (asset.dependencies.length) sections.push('参考底图 · ' + asset.dependencies.map(d => inline(d.sourceName)).join('、'))
      if (asset.propProduction && !isProductionAsset(asset)) sections.push(asset.propProduction.decision === 'integrated' ? '随场景或造型制作' : '待确认是否单独制作')
      if (asset.statePrompts?.length) {
        asset.statePrompts.forEach((state, index) => {
          const isDefault = index === 0
          const text = getDramaStatePromptText(asset, state, isDefault)
          const prompt = imagePromptBody(text)
          const { editPrompt } = text
          sections.push('#### 状态 · ' + inline(state.label) + (isDefault ? '（默认）' : ''))
          if (prompt.trim()) sections.push('**提示词**', promptBlock(isDefault ? includePropsInPrompt(asset, library.assets, prompt) : prompt))
          if (editPrompt?.trim() && editPrompt.trim() !== state.prompt.trim() && editPrompt.trim() !== prompt.trim()) {
            sections.push('**编辑提示词**', promptBlock(editPrompt))
          }
        })
      } else {
        const prompt = dramaAssetImagePrompt(asset) || asset.prompt.trim()
        if (prompt) sections.push(promptBlock(includePropsInPrompt(asset, library.assets, prompt)))
      }
      if (!asset.prompt.trim()) sections.push('待写词')
      else if (asset.dependencies.some(d => !d.editPrompt.trim())) sections.push('待补参考图编辑词')
    }
  }
  if (sections.length === 1) sections.push('本次分析没有资产。')
  return sections.join('\n\n') + '\n'
}
