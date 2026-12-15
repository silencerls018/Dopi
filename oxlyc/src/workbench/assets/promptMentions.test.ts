import { describe, it, expect } from 'vitest'
import { buildDramaCardReference } from '../../../electron/shared/drama/cardReference'
import { encodeMention, parsePromptSegments, hasMentions, projectPromptForDisplay, projectPromptForSend, removeMention } from './promptMentions'

const A = 'oxlyc-local://asset/p/a.png'
const B = 'https://pub/b.png'

describe('encode / parse round-trip', () => {
  it('encodes a url into a safe inline marker', () => {
    expect(encodeMention(A)).toBe(`@[asset:${encodeURIComponent(A)}]`)
  })

  it('preserves encoded file names when reading and removing a legacy raw URL', () => {
    const url = 'oxlyc-local://asset/p/assets/' + encodeURIComponent('场景 1.png')
    const legacy = '@[asset:' + url + ']'
    expect(parsePromptSegments(legacy)).toEqual([{ type: 'mention', url }])
    expect(projectPromptForSend(legacy, [url])).toBe('@image1')
    expect(removeMention(legacy + ' ' + encodeMention(url), url)).toBe('')
  })

  it('parses text + mention segments in order', () => {
    const prompt = `${encodeMention(A)} 牵着 ${encodeMention(B)} 走过草地`
    expect(parsePromptSegments(prompt)).toEqual([
      { type: 'mention', url: A },
      { type: 'text', value: ' 牵着 ' },
      { type: 'mention', url: B },
      { type: 'text', value: ' 走过草地' },
    ])
  })

  it('plain text → single text segment, no mentions', () => {
    expect(parsePromptSegments('阳光下的猫')).toEqual([{ type: 'text', value: '阳光下的猫' }])
    expect(hasMentions('阳光下的猫')).toBe(false)
    expect(hasMentions(`x ${encodeMention(A)}`)).toBe(true)
  })
})

describe('projectPromptForSend (R6 单源)', () => {
  it('editable previews preserve spacing and blank lines without changing send normalization', () => {
    const prompt = `  ${encodeMention(A)}  文本\n\n`
    expect(projectPromptForDisplay(prompt, [A], true)).toBe('  @image1  文本\n\n')
    expect(projectPromptForSend(prompt, [A])).toBe('@image1 文本')
  })

  it('shows a pending card once in plain-text previews, alongside numbered media and authored text', () => {
    const marker = encodeMention(buildDramaCardReference('p', 'prop-1', '手机'))
    const prompt = ['[素材引用]', marker + ' 手机 手机；', encodeMention(A) + ' 饰演主角。', '', '[剧本原文]', '手机 手机；'].join('\n')
    expect(projectPromptForDisplay(prompt, [A], true, { image: '图' })).toBe(
      '[素材引用]\n@手机；\n@图1 饰演主角。\n\n[剧本原文]\n手机 手机；')
    expect(projectPromptForDisplay(marker + ' 手机；', [])).toBe('@手机；')
  })

  it('keeps display-only card labels out of model projection', () => {
    const marker = encodeMention(buildDramaCardReference('p', 'prop-1', '手机'))
    const prompt = marker + ' 手机；' + encodeMention(A)
    expect(projectPromptForSend(prompt, [A], [], [], { image: '图' })).toBe('手机；@图1')
  })
  it('no-op on plain text (向后兼容)', () => {
    expect(projectPromptForSend('阳光下的猫', [A, B])).toBe('阳光下的猫')
  })

  it('替换标记为 @imageN,按有序数组定位', () => {
    const prompt = `${encodeMention(A)} 牵着 ${encodeMention(B)} 走`
    expect(projectPromptForSend(prompt, [A, B])).toBe('@image1 牵着 @image2 走')
  })

  it('编号 = url 在数组中的位置(顺序变则编号变,单源一致)', () => {
    const prompt = `${encodeMention(A)} 和 ${encodeMention(B)}`
    expect(projectPromptForSend(prompt, [B, A])).toBe('@image2 和 @image1')
  })

  it('数组里没有的 url(tile 已删)→ 标记移除', () => {
    const prompt = `${encodeMention(A)} 牵着 ${encodeMention(B)}`
    expect(projectPromptForSend(prompt, [B])).toBe('牵着 @image1')
  })

  it('同一素材多次引用 → 同一编号', () => {
    const prompt = `${encodeMention(A)} 再次 ${encodeMention(A)}`
    expect(projectPromptForSend(prompt, [A])).toBe('@image1 再次 @image1')
  })

  it('非编辑态预览与最终发送使用同一 @imageN 口径，不泄露内部 URL 标记', () => {
    const prompt = `${encodeMention(B)} 看向 ${encodeMention(A)}`
    expect(projectPromptForDisplay(prompt, [A, B])).toBe('@image2 看向 @image1')
  })

  it('图片、视频、音频分别按自己的结构化数组投影编号', () => {
    const video = 'https://x/reference.mp4'
    const audio = 'https://x/reference.mp3'
    const prompt = `${encodeMention(A)} 配合 ${encodeMention(video)} 和 ${encodeMention(audio)}`
    expect(projectPromptForSend(prompt, [A], [video], [audio])).toBe('@image1 配合 @video1 和 @audio1')
  })
})

// @ 标签按档案可配（2026-10-31 真机实测）：6home 线上**校验**提示词里的 @ 引用，只认 @图N / @音频N，
// 投影成英文 kind 会被上游直接拒（"提示词中的 @ 引用无效"）。缺省行为必须一个字不变。
describe('projectPromptForSend 的 @ 标签可按档案覆盖', () => {
  it('不传标签 → 沿用英文 kind（既有行为不变）', () => {
    const prompt = `${encodeMention(A)} 与 ${encodeMention('https://x/a.mp3')}`
    expect(projectPromptForSend(prompt, [A], [], ['https://x/a.mp3'])).toBe('@image1 与 @audio1')
  })

  it('传标签 → 按档案写法投影（6home 的 @图1 / @音频1）', () => {
    const audio = 'https://x/a.mp3'
    const prompt = `${encodeMention(A)} 与 ${encodeMention(audio)}`
    expect(projectPromptForSend(prompt, [A], [], [audio], { image: '图', audio: '音频' })).toBe('@图1 与 @音频1')
  })

  it('预览与发送用同一口径（标签一起传）', () => {
    const prompt = `${encodeMention(A)} 看向 ${encodeMention(B)}`
    expect(projectPromptForDisplay(prompt, [A, B], false, { image: '图' })).toBe('@图1 看向 @图2')
  })
})

describe('removeMention (删 tile 同步清 chip)', () => {
  const CN = 'oxlyc-local://asset/p/带 空格.png' // 含中文+空格,验 encodeURIComponent 整串匹配

  it('删掉该 url 的 chip,保留别的 chip,清理空格', () => {
    const prompt = `${encodeMention(A)} 牵着 ${encodeMention(B)} 走`
    expect(removeMention(prompt, A)).toBe(`牵着 ${encodeMention(B)} 走`)
  })

  it('同一 url 多次引用全删', () => {
    const prompt = `${encodeMention(A)} 和 ${encodeMention(A)} 一起`
    expect(removeMention(prompt, A)).toBe('和 一起')
  })

  it('含中文/空格的 url 也能精确匹配删除', () => {
    const prompt = `开始 ${encodeMention(CN)} 结束`
    expect(removeMention(prompt, CN)).toBe('开始 结束')
  })

  it('url 不在 prompt 中 → 原样返回(no-op)', () => {
    const prompt = `${encodeMention(A)} x`
    expect(removeMention(prompt, B)).toBe(prompt)
    expect(removeMention('纯文字', A)).toBe('纯文字')
    expect(removeMention('', A)).toBe('')
  })
})
