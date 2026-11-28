import fs from 'node:fs'
import path from 'node:path'
import { describe, expect, it } from 'vitest'

const source = fs.readFileSync(path.join(__dirname, 'AssetMentionSuggestionList.tsx'), 'utf8')

describe('@ 候选媒体分类', () => {
  it('一级分类固定为图片、视频、音频', () => {
    expect(source).toContain("const MEDIA: PromptMentionKind[] = ['image', 'video', 'audio']")
    expect(source).toContain('data-mention-kind={kind}')
  })

  it('媒体分类不会破坏当前参考、画布、项目素材的二级来源', () => {
    expect(source).toContain("current: 'assetLibrary.mentionGroupCurrent'")
    expect(source).toContain("canvas: 'assetLibrary.mentionGroupCanvas'")
    expect(source).toContain("library: 'assetLibrary.mentionGroupLibrary'")
    expect(source).toContain("['current', 'canvas', 'character', 'scene', 'prop', 'library']")
    expect(source).toContain('data-mention-section={row.section}')
  })
})
