import React from 'react'
import { createRoot } from 'react-dom/client'
import { OxlycBrand, OxlycAILabel, OxlycLogoMark, OxlycWordmark } from '../../src/design/identity'
import i18n from '../../src/i18n'
import { ProjectLibraryHeading } from '../../src/workbench/library/ProjectLibraryHeading'
import '@fontsource-variable/inter/wght.css'
import '@fontsource-variable/fraunces/wght.css'

void i18n.changeLanguage(new URLSearchParams(location.search).get('locale') || 'zh-CN')
const cases = [
  ['Windows 标题栏', <OxlycBrand markSize={18} wordSize={14} />],
  ['标准品牌标题', <OxlycBrand />],
  ['画布助手', <OxlycAILabel markSize={18} wordSize={13} suffix="AI" suffixVariant="dot" />],
  ['创作助手 · 中文', <OxlycAILabel markSize={18} wordSize={13} suffix="创作" />],
  ['创作助手 · 英文', <OxlycAILabel markSize={18} wordSize={13} suffix="Create" />],
  ['助手消息', <div className="flex items-center gap-1.5"><OxlycLogoMark size={16} /><OxlycWordmark fontSize={12} /></div>],
  ['欢迎页面', <OxlycBrand />],
  ['项目库标题', <ProjectLibraryHeading />],
] as const
createRoot(document.getElementById('root')!).render(
  <main style={{ padding: 32, maxWidth: 800, margin: 'auto', color: 'var(--oxlyc-ink)' }}>
    <h1 style={{ fontSize: 20, marginBottom: 24 }}>品牌图标与标题排版核对</h1>
    {cases.map(([label, content]) => <section key={label} data-brand-case={label} style={{ display: 'flex', alignItems: 'center', height: 64, borderBottom: '1px solid var(--oxlyc-line)' }}>
      <span style={{ width: 210, flexShrink: 0, fontSize: 12, color: 'var(--oxlyc-ink-60)' }}>{label}</span>
      <div data-brand-content>{content}</div>
    </section>)}
  </main>,
)
