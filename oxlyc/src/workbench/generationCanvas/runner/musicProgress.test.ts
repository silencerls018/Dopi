import { describe, expect, it, vi } from 'vitest'
import { generateAudio } from './audioActions'
import { runCatalogGenerationTask } from './catalogTaskActions'
import type { GenerationCanvasNode } from '../model/generationCanvasTypes'
import i18n from '../../../i18n'

vi.mock('./catalogTaskActions', () => ({ runCatalogGenerationTask: vi.fn() }))

const node = (capability: string): GenerationCanvasNode => ({
  id: 'a', kind: 'audio', title: 'Music', position: { x: 0, y: 0 }, meta: { elevenLabs: { capability } },
})

describe('music download progress on the canvas', () => {
  it.each(['music', 'stems'])('shows received bytes for %s in either language with no guessed percentage', async capability => {
    const onProgress = vi.fn()
    await generateAudio(node(capability), { onProgress })
    const receive = vi.mocked(runCatalogGenerationTask).mock.calls.at(-1)?.[1]?.onTextProgress
    const previous = i18n.language
    try {
      await i18n.changeLanguage('zh-CN')
      receive?.(1600)
      expect(onProgress).toHaveBeenLastCalledWith({ phase: 'generating', message: '正在接收音乐，已收到 1.6 KB' })
      await i18n.changeLanguage('en')
      receive?.(1250000)
      expect(onProgress).toHaveBeenLastCalledWith({ phase: 'generating', message: 'Receiving music · 1.3 MB received' })
    } finally {
      await i18n.changeLanguage(previous)
    }
  })

  it('leaves existing speech callbacks alone', async () => {
    const options = { onProgress: vi.fn(), onTextProgress: vi.fn() }
    await generateAudio(node('speech'), options)
    expect(vi.mocked(runCatalogGenerationTask).mock.calls.at(-1)?.[1]).toBe(options)
  })
})
