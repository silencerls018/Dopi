import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it } from 'vitest'
import { DramaWritingPreview } from './DramaWritingPreview'
import { StudioImagePrompt } from './StudioImagePrompt'
import { inspectDramaSubmission } from './generationPreviewSession'
import { resolveDramaImageWriting } from './generationWriting'
import type { DramaPromptLanguage } from '../../../electron/shared/drama/promptLanguage'

const zh = '深夜的候车室只剩一盏灯，旅客坐在窗边，望向远处的站台。'
const en = 'A lone traveller waits beside the window under a dim station light, looking towards the distant platform.'

describe('one editable image prompt', () => {
  function render(negativePrompt?: string, locked = false) {
    return renderToStaticMarkup(<DramaWritingPreview onEdit={() => {}} items={[
      { id: 'ticket', name: '车票', source: '摄影', prompt: '印刷车票', negativePrompt, locked },
    ]} />)
  }
  it('counts, shows and copies the complete body of a legacy split prompt', () => {
    const html = render('模糊，过曝')
    const body = '印刷车票\n\nNegative prompt: 模糊，过曝'
    expect(html).toContain('>' + body + '</textarea>')
    expect(html).toContain(body.length + ' 字符')
    expect(html).toContain('aria-label="复制成品提示词"')
    expect(html).not.toMatch(/负向|aria-expanded/u)
    expect(html.match(/<textarea/g)).toHaveLength(1)
  })
  it('keeps empty and read-only originals free of extra controls', () => {
    for (const html of [render(), render(''), render('', true)]) {
      expect(html).toContain('>印刷车票</textarea>')
      expect(html).not.toMatch(/负向|Negative prompt/u)
    }
    expect(render('水印', true)).toMatch(/\breadonly=""/i)
    expect(render('水印', true)).toContain('>印刷车票\n\nNegative prompt: 水印</textarea>')
  })
  it('does not repeat equivalent text in the submission preview', () => {
    const prompt = '印刷车票\n\nNegative prompt: 水印'
    const html = renderToStaticMarkup(<DramaWritingPreview items={[{
      id: 'ticket', name: '车票', source: '摄影', prompt: '印刷车票', negativePrompt: '水印',
      submission: { writing: { prompt, profile: { mode: 'asset', source: '资产提示词', fingerprint: '' } } },
    }]} />)
    expect(html.match(/<textarea/g)).toHaveLength(1)
    expect(html).toContain('>' + prompt + '</textarea>')
    expect(html).not.toContain('本次发送的成品提示词')
  })
  it('uses one field for a historical image and never adds the old exclusion back into a revised draft', () => {
    const version = { assetId: 'ticket', mediaKey: 'image', prompt: '印刷车票', negativePrompt: '水印' }
    const show = (draft?: { prompt: string }) => renderToStaticMarkup(<StudioImagePrompt
      version={version} active hasBase disabled={false} draft={draft} onEdit={() => {}} onSwitch={() => {}} />)
    const original = show()
    expect(original).toContain('>印刷车票\n\nNegative prompt: 水印</textarea>')
    expect(original).toContain('aria-label="清空提示词"')
    expect(original.match(/<textarea/g)).toHaveLength(1)
    const revised = show({ prompt: '软纸车票 --no logos' })
    expect(revised).toContain('>软纸车票 --no logos</textarea>')
    expect(revised).not.toContain('水印')
    expect(revised).toContain('恢复原文')
  })
})

function preview(prompt: string, language: DramaPromptLanguage) {
  const submission = inspectDramaSubmission(() => resolveDramaImageWriting({
    prompt, profile: { mode: 'asset', source: '本次手动编辑', fingerprint: '' },
  }, language))
  return renderToStaticMarkup(<DramaWritingPreview onEdit={() => {}} items={[{
    id: 'station', name: '候车室', source: '资产卡', prompt, submission,
  }]} />)
}

describe('generation confirmation language', () => {
  it.each([['en', '英文', en], ['zh', '中文', zh]] as const)('uses the final %s body as the only editable prompt', (language, label, text) => {
    const screen = preview('中文：' + zh + '\nEnglish: ' + en, language)
    expect(screen).toContain('本次发送 · ' + label)
    expect(screen).not.toContain('本次发送的成品提示词')
    expect(screen.match(/<textarea/g)).toHaveLength(1)
    expect(screen).not.toMatch(/\breadonly=""/i)
    expect(screen).not.toContain(language === 'en' ? zh : en)
    expect(screen).toContain('>' + text + '</textarea>')
  })

  it('keeps a Chinese-only original editable without claiming it will be sent in English', () => {
    const screen = preview(zh, 'en')
    expect(screen).toContain('本次发送 · 原文')
    expect(screen).toContain('>' + zh + '</textarea>')
    expect(screen).not.toContain('本次发送 · 英文')
  })

  it('shows an actionable error and the editable original when boundaries are ambiguous', () => {
    const screen = preview(zh + '\n\n' + en, 'en')
    expect(screen).toContain('role="alert"')
    expect(screen).toContain('中文：')
    expect(screen).toContain(zh + '\n\n' + en)
    expect(screen).not.toContain('本次发送 ·')
  })
})

it('previews the target and its reference when a prerequisite comes first', () => {
  const html = renderToStaticMarkup(<DramaWritingPreview items={[
    { id: 'base', name: '角色原型', source: '资产卡', prompt: '基础造型' },
    { id: 'target', name: '雨衣', source: '摄影', prompt: '换上防水雨衣' },
  ]} selection={{ id: 'target', select: () => {} }} renderReference={id => <span>{id + '-reference'}</span>} />)
  expect(html).toContain('target-reference')
  expect(html).toContain('换上防水雨衣')
  expect(html).not.toContain('base-reference')
  expect(html).not.toContain('基础造型')
})
