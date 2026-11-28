import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it } from 'vitest'
import { DramaWritingPreview } from './DramaWritingPreview'
import { inspectDramaSubmission } from './generationPreviewSession'
import { resolveDramaImageWriting } from './generationWriting'
import type { DramaPromptLanguage } from '../../../electron/shared/drama/promptLanguage'

const zh = '深夜的候车室只剩一盏灯，旅客坐在窗边，望向远处的站台。'
const en = 'A lone traveller waits beside the window under a dim station light, looking towards the distant platform.'

function preview(prompt: string, language: DramaPromptLanguage) {
  const submission = inspectDramaSubmission(() => resolveDramaImageWriting({
    prompt, profile: { mode: 'asset', source: '本次手动编辑', fingerprint: '' },
  }, language))
  return renderToStaticMarkup(<DramaWritingPreview onEdit={() => {}} items={[{
    id: 'station', name: '候车室', source: '资产卡', prompt, submission,
  }]} />)
}

describe('generation confirmation language', () => {
  it.each([['en', '英文', en], ['zh', '中文', zh]] as const)('shows the final %s body alongside a bilingual edit', (language, label, text) => {
    const screen = preview('中文：' + zh + '\nEnglish: ' + en, language)
    expect(screen).toContain('本次发送 · ' + label)
    expect(screen).toContain('本次发送的成品提示词')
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
