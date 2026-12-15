import React from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { afterEach, describe, expect, it, vi } from 'vitest'
import i18n from '../../i18n'
import { AgentRuntimeUpdateError } from './AgentRuntimeUpdateError'

const assets = Array.from({ length: 45 }, (_, index) =>
  `.build/.official-webapp-build-123/product/assets/chunk-${index}.js 89.25 kB | gzip: 26.11 kB`).join('\n')
const incompatible = 'Error: Pinned Hermes custom model picker changed; review the embedded catalog-only adapter before building.'
const render = (message: string, details?: string) => renderToStaticMarkup(<AgentRuntimeUpdateError message={message} details={details} />)
const summary = (html: string) => html.split('<details')[0]

afterEach(async () => { await i18n.changeLanguage('zh-CN'); vi.unstubAllGlobals() })

describe('Hermes update failure', () => {
  it.each(['zh-CN', 'en'])('explains the model picker failure in %s ahead of collapsed, selectable diagnostics', async language => {
    await i18n.changeLanguage(language)
    const writeText = vi.fn()
    vi.stubGlobal('navigator', { clipboard: { writeText } })
    const html = render(`Hermes 界面构建失败：${assets}\n${incompatible}\n    at modelPickerEntry (file:///build.mjs:1:1)`)
    expect(summary(html)).toContain(i18n.t('settings.ai.runtime.update.buildFailed'))
    expect(summary(html)).toContain(i18n.t('settings.ai.runtime.update.modelPickerChanged'))
    expect(summary(html)).not.toMatch(/gzip:|Error:|chunk-0|modelPickerEntry/)
    expect(html).not.toMatch(/<details[^>]*\bopen=/)
    expect(html).toMatch(/<pre[^>]*max-h-64 select-text overflow-auto/)
    expect(html).toContain('chunk-44.js')
    expect(html).toContain(incompatible)
    expect(html).toContain(i18n.t('portableRuntime.copyError'))
    expect(writeText).not.toHaveBeenCalled()
  })

  it('recognizes a compact build failure and a separate portable error report', () => {
    for (const html of [render('Hermes 界面构建失败：' + incompatible), render('更新失败', incompatible)]) {
      expect(summary(html)).toContain('模型选择器')
      expect(html.split(incompatible)).toHaveLength(2)
    }
  })

  it('selects a concrete error behind Vite output, masking credentials before display or copying', () => {
    const html = render(`Hermes 界面构建失败：${assets}\n✓ built in 1s\nError: ENOSPC, cannot write file\nAuthorization: Bearer fixture-secret`)
    expect(summary(html)).toContain('ENOSPC, cannot write file')
    expect(summary(html)).not.toMatch(/gzip:|built in/)
    expect(html).not.toContain('fixture-secret')
  })

  it('shows no invented cause if only a size listing survives', () => {
    const html = render('Hermes 界面构建失败：' + assets)
    expect(summary(html)).toContain('Hermes 界面构建失败')
    expect(summary(html)).not.toMatch(/模型选择器|chunk-|gzip:/)
    expect(html).toContain('chunk-44.js')
  })

  it('keeps a short actionable message inline and caps a long single line without losing the original', () => {
    expect(render('请先关闭占用程序。')).not.toContain('<details')
    const html = render('EACCES ' + 'path/'.repeat(90) + 'missing-file')
    expect(summary(html)).toContain('…')
    expect(summary(html)).not.toContain('missing-file')
    expect(html).toContain('missing-file')
    expect(render('下载未完成，请重试。', 'FIXTURE_INSTALL_FAILED')).toMatch(/<details[^>]*\bopen=/)
  })
})
