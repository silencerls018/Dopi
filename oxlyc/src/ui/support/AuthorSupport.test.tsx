import React from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { afterEach, describe, expect, it, vi } from 'vitest'
import i18n from '../../i18n'
import { AuthorSupport } from './AuthorSupport'
import { AuthorContactButton } from './AuthorContactButton'
import { AuthorContactChannels } from './AuthorContactChannels'
import { AUTHOR_DOUYIN, AUTHOR_WECHAT, CO_CREATOR_DOUYIN, CO_CREATOR_DOUYIN_NAME, CO_CREATOR_WECHAT_NAME } from './supportContact'
import { RootErrorBoundary } from '../ErrorBoundary'
import { AboutSection } from '../../workbench/settings/AboutSection'
import { PortableRuntimeError } from '../../workbench/settings/PortableRuntimeError'
import { CanvasAgentConnectionPanel } from '../../workbench/settings/CanvasAgentConnectionPanel'
import { useCanvasClientSetup } from '../../workbench/settings/useCanvasClientSetup'

vi.mock('../app-shell/useUpdater', () => ({ useUpdater: () => ({ supported: false, appInfo: { version: 'test', platform: 'win32', arch: 'x64' } }) }))

afterEach(() => { void i18n.changeLanguage('zh-CN'); vi.unstubAllGlobals() })

describe('author support in existing help and error panels', () => {
  it('shows all four contact codes together, with copy controls only for actual account IDs', async () => {
    for (const language of ['zh-CN', 'en']) {
      await i18n.changeLanguage(language)
      const html = renderToStaticMarkup(<AuthorContactChannels />)
      expect(html.match(/data-contact-group="[^"]+"/g)).toEqual(['data-contact-group="author"', 'data-contact-group="coCreators"'])
      expect(html.match(/data-contact-channel="[^"]+"/g)).toEqual(
        ['wechat', 'douyin', 'wechat', 'douyin'].map(name => 'data-contact-channel="' + name + '"'),
      )
      expect(html.match(/<img /g)).toHaveLength(4)
      expect(html.match(/<button /g)).toHaveLength(3)
      for (const id of [AUTHOR_WECHAT, AUTHOR_DOUYIN, CO_CREATOR_DOUYIN]) expect(html).toContain('value="' + id + '"')
      expect(html).toContain(CO_CREATOR_WECHAT_NAME)
      expect(html).toContain(CO_CREATOR_DOUYIN_NAME)
      expect(html).not.toContain('value="' + CO_CREATOR_WECHAT_NAME + '"')
      expect(html).not.toMatch(/wechat-pay|support\.contact\.|role="tab"/)
    }
  })

  it('offers localized contact actions without mounting the dialog or codes on first paint', async () => {
    for (const language of ['zh-CN', 'en']) {
      await i18n.changeLanguage(language)
      for (const place of ['canvas', 'general', 'about'] as const) {
        const html = renderToStaticMarkup(<AuthorContactButton place={place} />)
        expect(html).toContain(i18n.t('support.contact.invite.' + place))
        expect(html).toContain('aria-haspopup="dialog"')
        expect(html).toContain('aria-expanded="false"')
        expect(html).not.toMatch(/support\.contact\.|<dialog|<img|<canvas/)
      }
    }
  })

  it('renders a selectable contact and explicit copy action in both languages without copying on render', async () => {
    const writeText = vi.fn()
    vi.stubGlobal('navigator', { clipboard: { writeText } })
    for (const language of ['zh-CN', 'en']) {
      await i18n.changeLanguage(language)
      const html = renderToStaticMarkup(<AuthorSupport context="about" />)
      expect(html).toContain(AUTHOR_WECHAT)
      expect(html).toContain(i18n.t('support.copyWechat'))
      expect(html).not.toContain(i18n.t('support.errorHint'))
      expect(html).toContain('select-text')
    }
    expect(writeText).not.toHaveBeenCalled()
  })

  it('keeps About contact separate from failures', () => {
    const about = renderToStaticMarkup(<AboutSection onClose={vi.fn()} />)
    expect(about).toContain(AUTHOR_WECHAT)
    expect(about).toContain('data-author-invite="about"')
    expect(about).toContain(i18n.t('support.copyWechat'))
    expect(about).toContain('test')
  })

  it('shows contact in the connection panel only on failure', () => {
    vi.stubGlobal('window', {})
    function Connection({ error }: { error: string }) {
      const clientSetup = useCanvasClientSetup(false, vi.fn())
      return <CanvasAgentConnectionPanel agent="traedesktop" available clientSetup={clientSetup}
        connection={{ status: null, pending: null, error, loginOpened: false }} onVerify={vi.fn()} onLogin={vi.fn()} />
    }
    expect(renderToStaticMarkup(<Connection error="" />)).not.toContain(AUTHOR_WECHAT)
    const connection = renderToStaticMarkup(<Connection error="Unable to verify" />)
    expect(connection).toContain(i18n.t('settings.connections.canvasAgents.desktopVerify'))
    expect(connection).toContain('Unable to verify')
    expect(connection).toContain(AUTHOR_WECHAT)
    expect(connection).not.toContain('data-author-invite')
  })

  it('preserves the original runtime error and shows no contact when there is no failure', () => {
    expect(renderToStaticMarkup(<PortableRuntimeError />)).toBe('')
    const html = renderToStaticMarkup(<PortableRuntimeError details="Synthetic runtime failure: code 123" />)
    expect(html).toContain('Synthetic runtime failure: code 123')
    expect(html).not.toContain('data-author-invite')
    expect(html).toContain(i18n.t('portableRuntime.copyError'))
    expect(html).toContain(AUTHOR_WECHAT)
  })

  it('leaves healthy content alone and retains reload and error details in the fatal fallback', () => {
    const boundary = new RootErrorBoundary({ children: <span>healthy app</span> })
    expect(renderToStaticMarkup(<>{boundary.render()}</>)).toBe('<span>healthy app</span>')
    boundary.state = { error: new Error('Synthetic renderer failure'), info: 'fixture component' }
    const html = renderToStaticMarkup(<>{boundary.render()}</>)
    expect(html).toContain('Synthetic renderer failure')
    expect(html).toContain(i18n.t('errors.copyDetails'))
    expect(html).toContain(i18n.t('common.reload'))
    expect(html).toContain(AUTHOR_WECHAT)
  })
})
