import { describe, expect, it } from 'vitest'
import { promptToContent } from './promptEditorContent'
import { encodeMention } from './promptMentions'

const A = 'oxlyc-local://asset/a.png'
const B = 'oxlyc-local://asset/b.png'

describe('promptToContent mention numbering', () => {
  it('按有序参考图列表给 chip 标注 图片N，而不是按 prompt 出现顺序', () => {
    const content = promptToContent(`${encodeMention(A)} 和 ${encodeMention(B)}`, [B, A])
    expect(content.content?.[0]?.content).toEqual([
      { type: 'assetMention', attrs: { url: A, index: 2, kind: 'image', label: null } },
      { type: 'text', text: ' 和 ' },
      { type: 'assetMention', attrs: { url: B, index: 1, kind: 'image', label: null } },
    ])
  })

  it('已不在参考图列表里的旧引用不伪造编号', () => {
    const content = promptToContent(encodeMention(A), [B])
    expect(content.content?.[0]?.content).toEqual([
      { type: 'assetMention', attrs: { url: A, index: null, kind: 'image', label: null } },
    ])
  })

  it('档案声明的措辞随参考带进 chip（6home：图1；其余档案 label 为 null → 回落通用措辞）', () => {
    const content = promptToContent(encodeMention(A), [{ url: A, kind: 'image', index: 1, label: '图' }])
    expect(content.content?.[0]?.content).toEqual([
      { type: 'assetMention', attrs: { url: A, index: 1, kind: 'image', label: '图' } },
    ])
  })
})
