import React from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { afterEach, describe, expect, it, vi } from 'vitest'
import i18n from '../../i18n'
import { AuthorSupport } from './AuthorSupport'
import { SUPPORT_URL } from './supportContact'
import { RootErrorBoundary } from '../ErrorBoundary'
import { AboutSection } from '../../workbench/settings/AboutSection'
import { PortableRuntimeError } from '../../workbench/settings/PortableRuntimeError'
import { NativeCanvasConnectionHelp } from '../../workbench/generationCanvas/components/NativeCanvasConnectionHelp'

vi.mock('../app-shell/useUpdater', () => ({ useUpdater: () => ({ supported: false, appInfo: { version: 'test', platform: 'win32', arch: 'x64' } }) }))

afterEach(() => { void i18n.changeLanguage('zh-CN'); vi.unstubAllGlobals() })

describe('author support in existing help and error panels', () => {
  it('links to the public issue tracker in both languages', async () => {
    for (const language of ['zh-CN', 'en']) {
      await i18n.changeLanguage(language)
      const html = renderToStaticMarkup(<AuthorSupport context="about" />)
      expect(html).toContain(SUPPORT_URL)
      expect(html).toContain(i18n.t('support.openIssues'))
      expect(html).not.toContain(i18n.t('support.errorHint'))
      expect(html).toContain('target="_blank"')
    }
  })

  it('keeps About contact separate from failures and places connection help inside its existing closed details', () => {
    const about = renderToStaticMarkup(<AboutSection onClose={vi.fn()} />)
    expect(about).toContain(SUPPORT_URL)
    expect(about).toContain('test')
    const connection = renderToStaticMarkup(<NativeCanvasConnectionHelp agent="traedesktop" />)
    expect(connection).toContain('请先在 TRAE CN 完成登录')
    expect(connection).toContain(SUPPORT_URL)
    expect(connection).toMatch(/^<details[^>]*>/)
    expect(connection).not.toMatch(/^<details[^>]*\bopen=/)
  })

  it('preserves the original runtime error and shows no contact when there is no failure', () => {
    expect(renderToStaticMarkup(<PortableRuntimeError />)).toBe('')
    const html = renderToStaticMarkup(<PortableRuntimeError details="Synthetic runtime failure: code 123" />)
    expect(html).toContain('Synthetic runtime failure: code 123')
    expect(html).toContain(i18n.t('portableRuntime.copyError'))
    expect(html).toContain(SUPPORT_URL)
  })

  it('leaves healthy content alone and retains reload and error details in the fatal fallback', () => {
    const boundary = new RootErrorBoundary({ children: <span>healthy app</span> })
    expect(renderToStaticMarkup(<>{boundary.render()}</>)).toBe('<span>healthy app</span>')
    boundary.state = { error: new Error('Synthetic renderer failure'), info: 'fixture component' }
    const html = renderToStaticMarkup(<>{boundary.render()}</>)
    expect(html).toContain('Synthetic renderer failure')
    expect(html).toContain(i18n.t('errors.copyDetails'))
    expect(html).toContain(i18n.t('common.reload'))
    expect(html).toContain(SUPPORT_URL)
  })
})
