import { describe, expect, it } from 'vitest'
import { disconnectedMentionUrls } from './disconnectedMentions'
import { buildDramaCardReference } from '../../../electron/shared/drama/cardReference'
import { contentToPrompt, promptToContent } from './promptEditorContent'
import { encodeMention } from './promptMentions'

const A = 'oxlyc-local://asset/a.png'
const B = 'oxlyc-local://asset/b.png'

describe('prompt editor line breaks', () => {
  it('keeps soft breaks, empty lines and mentions when opening a second editor', () => {
    const text = contentToPrompt({
      type: 'doc',
      content: [
        { type: 'paragraph', content: [
          { type: 'text', text: '摄影：', marks: [{ type: 'code' }] },
          { type: 'hardBreak' },
          { type: 'text', text: '写实太空科幻。' },
          { type: 'hardBreak' },
          { type: 'hardBreak' },
          { type: 'text', text: '美术资产：' },
        ] },
        { type: 'paragraph', content: [
          { type: 'assetMention', attrs: { url: A } },
          { type: 'hardBreak' },
          { type: 'assetMention', attrs: { url: B } },
          { type: 'hardBreak' },
        ] },
      ],
    })
    const lines = ['摄影：', '写实太空科幻。', '', '美术资产：', encodeMention(A), encodeMention(B), '']
    expect(text).toBe(lines.join('\n'))
    const reopened = promptToContent(text, [A, B])
    expect(reopened.content).toHaveLength(lines.length)
    expect(contentToPrompt(reopened)).toBe(text)
  })
})

describe('disconnected canvas references', () => {
  const card = buildDramaCardReference('project', 'actor', '演员')
  const image = { id: 'image', kind: 'image' as const, position: { x: 0, y: 0 }, title: '图片',
    prompt: encodeMention(A) + '@[asset:' + B + ']' + encodeMention(card) }

  it.each(['image', 'scene', 'character', 'keyframe'] as const)('flags only detached files on %s nodes', kind => {
    expect(disconnectedMentionUrls({ ...image, kind }, [])).toEqual([A, B])
  })

  it('preserves manual uploads, legacy single-image inputs, director bindings and asset cards', () => {
    const saved = { ...image, meta: { referenceImageUrl: ' ' + A, referenceImageUrls: [B] } }
    expect(disconnectedMentionUrls(saved, [])).toEqual([])
    const bound = { ...image, meta: { directorReferenceBindings: [{ url: B }] } }
    expect(disconnectedMentionUrls(bound, [])).toEqual([A])
  })

  it('leaves pinned video card files and blocking references to their own binding rules', () => {
    expect(disconnectedMentionUrls({ ...image, kind: 'video' }, [])).toEqual([])
    const meta = { blockingForVideoNodeId: 'scene', sceneDraftKey: 'shot-blocking:scene' }
    expect(disconnectedMentionUrls({ ...image, meta }, [])).toEqual([])
  })

  it.each(['image', 'video', 'audio', 'text', 'model3d'] as const)('uses the same occurrence count on %s nodes', kind => {
    const clip = 'https://example.test/movie.mp4?v=1'
    const sound = 'file:///music.wav'
    const prompt = [A, B, clip, sound, A].map(encodeMention).join('和')
    const node = { ...image, kind, prompt }
    const refs = [{ url: B, kind: 'image' as const, index: 1 }]
    expect(disconnectedMentionUrls(node, refs)).toEqual([A, clip, sound, A])
    expect(disconnectedMentionUrls(node, refs, { referenceVideos: [clip], referenceAudios: [sound] })).toEqual([A, A])
    const meta = { referenceImageUrls: [A], referenceVideoUrls: [clip], referenceAudioUrls: [sound] }
    expect(disconnectedMentionUrls({ ...node, meta }, refs)).toEqual([])
    expect(contentToPrompt(promptToContent(prompt, refs))).toBe(prompt)
  })

  it('distinguishes an unlinked body marker from explicit shot inputs', () => {
    const node = { ...image, kind: 'video' as const, prompt: encodeMention(A) + ' 开场\n[素材引用]\n' + encodeMention(B) }
    expect(disconnectedMentionUrls(node, [])).toEqual([A])
    expect(disconnectedMentionUrls(node, [], { firstFrameUrl: A })).toEqual([])
  })

  it('keeps video and audio icons for unnumbered chips on reload', () => {
    const doc = promptToContent(encodeMention('file:///a.mp4') + encodeMention('https://example.test/b.wav?v=1'))
    expect(doc.content?.[0].content?.map(item => item.attrs?.kind)).toEqual(['video', 'audio'])
  })
})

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

describe('asset card reference captions', () => {
  it.each([
    ['手机', ' 手机 手机', '；'],
    ['ADRIAN CROSS（雨衣）', ' ADRIAN CROSS（雨衣）', '。'],
  ])('folds repeated labels for %s while preserving the saved reference across edits', (name, caption, punctuation) => {
    const url = buildDramaCardReference('p', 'card-1', name)
    const prompt = '[素材引用]\n' + encodeMention(url) + caption + punctuation + '\n[剧本原文]\n原文。'
    const doc = promptToContent(prompt)
    expect(doc.content?.[1]?.content).toEqual([
      expect.objectContaining({ type: 'assetMention', attrs: expect.objectContaining({ url }) }),
      { type: 'text', text: punctuation },
    ])
    expect(contentToPrompt(doc)).toBe(prompt)
    doc.content!.at(-1)!.content = [{ type: 'text', text: '改动后的原文。' }]
    expect(contentToPrompt(doc)).toBe(prompt.replace('原文。', '改动后的原文。'))
  })

  it('leaves authored prose following a reference intact', () => {
    const url = buildDramaCardReference('p', 'prop-1', '手机')
    const lines = ['[素材引用]', encodeMention(url) + ' 手机壳是蓝色的。', '[剧本原文]', encodeMention(url) + ' 手机 手机；']
    const doc = promptToContent(lines.join('\n'))
    expect(doc.content?.[1]?.content?.at(-1)).toEqual({ type: 'text', text: ' 手机壳是蓝色的。' })
    expect(doc.content?.[3]?.content?.at(-1)).toEqual({ type: 'text', text: ' 手机 手机；' })
    expect(contentToPrompt(doc)).toBe(lines.join('\n'))
  })
})
