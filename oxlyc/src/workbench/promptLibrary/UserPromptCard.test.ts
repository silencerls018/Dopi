import React from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it, vi } from 'vitest'
import type { LibraryPrompt } from '../api/promptLibraryApi'

vi.mock('react-i18next', () => ({ useTranslation: () => ({ t: (key: string) => ({
  'libraries.prompt.card.video': '视频', 'libraries.prompt.card.image': '图片',
  'libraries.prompt.card.mine': '我的', 'libraries.prompt.card.edit': '编辑',
  'libraries.prompt.card.delete': '删除',
}[key] ?? key) }) }))
vi.mock('../../design', () => ({
  Tooltip: ({ children }: { children: React.ReactNode }) => React.createElement(React.Fragment, null, children),
  TooltipTrigger: ({ children }: { children: React.ReactNode }) => React.createElement(React.Fragment, null, children),
  TooltipContent: () => null,
}))

import { UserPromptCard } from './UserPromptCard'

describe('prompt card labels and actions', () => {
  it.each(['image', 'video'] as const)('%s uses a legible type/title without inline action buttons', (type) => {
    const prompt = { id: 'test', title: '雨夜运镜', prompt: '雨中的街道', mediaUrl: 'local://cover', mediaType: type, promptType: type } as LibraryPrompt
    const markup = renderToStaticMarkup(React.createElement(UserPromptCard, { prompt, onSelect: vi.fn(), onSendToCanvas: vi.fn(), onEdit: vi.fn(), onDelete: vi.fn() }))
    const typeLabel = type === 'image' ? '图片' : '视频'
    expect(markup).toContain(`aria-label="${typeLabel}"`)
    expect(markup).toContain(`title="${typeLabel}"`)
    expect(markup).not.toContain(`>${typeLabel}<`)
    expect(markup).toContain('<svg')
    expect(markup).toContain('width="21"')
    expect(markup).toContain('雨夜运镜')
    expect(markup).toContain('bg-black/80 text-white')
    expect(markup).not.toContain('我的')
    expect(markup).not.toContain('<button')
    expect(markup).toContain('select-none')
    expect(markup).toContain('draggable="false"')
    expect(markup).not.toContain('编辑')
    expect(markup).not.toContain('删除')
  })
})
