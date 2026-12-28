import React from 'react'
import { createInstance } from 'i18next'
import { I18nextProvider } from 'react-i18next'
import { renderToStaticMarkup } from 'react-dom/server'
import { afterEach, expect, it } from 'vitest'
import { setUiTextLocale } from '../../../../electron/i18n/uiText'
import { enGenerationCommon, zhGenerationCommon } from '../../../i18n/locales/generationCommon'
import { CanvasAssistantHeader } from './CanvasAssistantHeader'

afterEach(() => setUiTextLocale('zh-CN'))

async function renderHeader(language: string, mode: 'native' | 'hermes') {
  const i18n = createInstance()
  setUiTextLocale(language)
  await i18n.init({
    lng: language,
    resources: {
      zh: { translation: { generationCommon: zhGenerationCommon } },
      en: { translation: { generationCommon: enGenerationCommon } },
    },
  })
  return renderToStaticMarkup(<I18nextProvider i18n={i18n}>
    <CanvasAssistantHeader projectId="test" roleId="canvas" disabled={false} mode={mode} agent="codex"
      onModeChange={() => {}} onNewConversation={() => {}} onCollapse={() => {}} onPreviewHistory={() => {}} />
  </I18nextProvider>)
}

it.each([
  ['zh', 'Dopi 画布助手', 'Hermes 模式', 'Hermes Agent 调用你在下方选择的模型'],
  ['en', 'Dopi Canvas Assistant', 'Hermes mode', 'Hermes Agent to run the model you select below'],
])('identifies Dopi as the assistant and Hermes as the runtime in %s', async (language, title, mode, hint) => {
  const header = await renderHeader(language, 'hermes')
  expect(header).toContain('<strong class="canvas-assistant__panel-title">' + title + '</strong>')
  for (const action of language === 'en' ? ['New chat', 'Chat history', 'Collapse assistant'] : ['新对话', '会话历史', '收起助手']) {
    expect(header).toContain('aria-label="' + action + '"')
  }
  expect(header).not.toContain('canvas-assistant__current-agent')
  expect(header).toContain('aria-label="' + mode + '"')
  expect(header).toContain(hint)
  expect(header).toMatch(/aria-pressed="true"[^>]*>\s*<img[^>]*>Hermes\s*<\/button>/)
})

it('keeps the selected local agent visible when Hermes is inactive', async () => {
  const header = await renderHeader('zh', 'native')
  expect(header).toMatch(/class="canvas-assistant__current-agent">.*Codex<\/span>/)
  expect(header).toMatch(/aria-pressed="false"[^>]*>\s*<img[^>]*>Hermes\s*<\/button>/)
})
